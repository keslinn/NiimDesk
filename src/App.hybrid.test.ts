// @vitest-environment happy-dom
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { flushSync, mount, tick, unmount } from "svelte";
import App from "./App.svelte";
import { configureFabric } from "./defaults";
import { CustomCanvas } from "./fabric-object/custom_canvas";
import { ExportedLabelTemplateSchema } from "./types";
import * as hybrid from "./utils/hybrid_storage";
import { CanvasUtils } from "./utils/canvas_utils";
import { LocalStoragePersistence } from "./utils/persistence";
import {
  HYBRID_MARKER_KEY,
  HYBRID_META_KEY,
  ensureHybridStorage,
  resetHybridStorageForTests,
} from "./utils/hybrid_storage";
import { installFakeIndexedDB, uninstallFakeIndexedDB, type FakeIndexedDB } from "./test/fake_indexeddb";
import {
  availableTransports,
  connectionError,
  connectionFailure,
  connectionState,
  connectionType,
  heartbeat,
  printerName,
} from "./printer";

class QueueLocks {
  private chain: Promise<unknown> = Promise.resolve();
  request(
    _name: string,
    optionsOrCallback: unknown,
    maybeCallback?: () => Promise<unknown>,
  ) {
    const callback = typeof optionsOrCallback === "function"
      ? optionsOrCallback as () => Promise<unknown>
      : maybeCallback!;
    const run = this.chain.then(() => callback());
    this.chain = run.then(() => undefined, () => undefined);
    return run;
  }
}

const locks = new QueueLocks();

let app: ReturnType<typeof mount> | undefined;
let canvas: CustomCanvas;
let factory: FakeIndexedDB;

async function settle() {
  await tick();
  await new Promise(resolve => setTimeout(resolve, 0));
  await tick();
}

async function mountApp() {
  app = mount(App, { target: document.body });
  flushSync();
  await settle();
}

async function unmountApp() {
  if (!app) return;
  await unmount(app);
  app = undefined;
}

const defaultTemplate = () => ExportedLabelTemplateSchema.parse({
  title: "Hybrid startup default",
  label: { size: { width: 320, height: 168 }, dpmm: 8, printDirection: "left" },
  canvas: { version: "7.4.0", objects: [{ type: "Circle", radius: 14 }] },
});

const degradation = () => document.querySelector<HTMLElement>(".storage-degradation");

beforeEach(() => {
  localStorage.clear();
  document.body.innerHTML = "";
  resetHybridStorageForTests();
  factory = installFakeIndexedDB();
  Object.defineProperty(globalThis.navigator, "locks", { configurable: true, value: locks });
  configureFabric();
  connectionState.set("disconnected");
  connectionError.set("");
  connectionFailure.set(undefined);
  connectionType.set("bluetooth");
  printerName.set("");
  heartbeat.set(undefined);
  availableTransports.set({ webBluetooth: false, webSerial: false, capacitorBle: false });
  Object.defineProperty(document, "fonts", {
    configurable: true,
    value: { load: async () => [], check: () => true },
  });
  vi.spyOn(HTMLCanvasElement.prototype, "getContext").mockImplementation(function (this: HTMLCanvasElement) {
    let matrix: [number, number, number, number, number, number] = [1, 0, 0, 1, 0, 0];
    const stack: typeof matrix[] = [];
    return new Proxy({
      canvas: this,
      save: () => stack.push(matrix),
      restore: () => { matrix = stack.pop() ?? matrix; },
      transform: () => {},
      getTransform: () => {
        const [a, b, c, d, e, f] = matrix;
        return { a, b, c, d, e, f };
      },
      measureText: (text: string) => ({
        width: text.length * 8,
        actualBoundingBoxAscent: 9,
        actualBoundingBoxDescent: 1,
      }),
    }, { get: (context, prop) => Reflect.get(context, prop) ?? (() => {}) }) as unknown as CanvasRenderingContext2D;
  });
  const setPadding = CustomCanvas.prototype.setEditorPadding;
  vi.spyOn(CustomCanvas.prototype, "setEditorPadding").mockImplementation(function (this: CustomCanvas, padding) {
    canvas = this;
    return setPadding.call(this, padding);
  });
});

afterEach(async () => {
  await unmountApp();
  vi.restoreAllMocks();
  resetHybridStorageForTests();
  uninstallFakeIndexedDB();
  Reflect.deleteProperty(document, "fonts");
  localStorage.clear();
});

describe("App hybrid storage startup", () => {
  it("migrates the old default template and applies it after async storage initialization", async () => {
    const raw = JSON.stringify(defaultTemplate());
    localStorage.setItem("default_template", raw);
    localStorage.setItem("locale", "en");

    await mountApp();
    await vi.waitFor(() => expect(canvas.getObjects().some(object => object.type.toLowerCase() === "circle")).toBe(true));

    expect(factory.records().get("default_template")).toBe(raw);
    expect(localStorage.getItem("default_template")).toBe(raw);
    expect(localStorage.getItem(HYBRID_MARKER_KEY)).not.toBeNull();
    expect(factory.meta().get(HYBRID_META_KEY)).toMatchObject({ state: "active" });
    expect(document.querySelector(".startup-notice")).toBeNull();
    expect(degradation()).toBeNull();
    expect(LocalStoragePersistence.storageWarning()).toBeNull();
  });

  it("keeps the editor usable with a clear bilingual fallback notice when migration fails", async () => {
    const raw = JSON.stringify(defaultTemplate());
    localStorage.setItem("default_template", raw);
    factory.failWrites = true;

    await mountApp();
    await vi.waitFor(() => expect(canvas.getObjects().some(object => object.type.toLowerCase() === "circle")).toBe(true));

    await vi.waitFor(() => expect(degradation()).toBeTruthy());
    expect(degradation()!.textContent).toContain("原始 localStorage");
    expect(degradation()!.textContent).toContain("未覆盖");
    expect(localStorage.getItem("default_template")).toBe(raw);
    expect(localStorage.getItem(HYBRID_MARKER_KEY)).toBeNull();
    expect(factory.records().size).toBe(0);
  });

  it("does not show the stale default when migrated storage is temporarily unavailable", async () => {
    const raw = JSON.stringify(defaultTemplate());
    localStorage.setItem("default_template", raw);
    await ensureHybridStorage();
    factory.openMode = "fail";
    resetHybridStorageForTests();

    await mountApp();
    await vi.waitFor(() => expect(degradation()).toBeTruthy());
    expect(degradation()!.textContent).toContain("IndexedDB");
    expect(degradation()!.textContent).toContain("未覆盖");
    await settle();
    // The starter label remains editable; the old localStorage default is not
    // treated as current.
    expect(canvas.getObjects().some(object => object.type.toLowerCase() === "circle")).toBe(false);
    expect(canvas.getObjects().some(object => object.type.toLowerCase() === "textbox")).toBe(true);
    expect(localStorage.getItem("default_template")).toBe(raw);
  });

  it("returns to the content language and notices on interface language changes", async () => {
    factory.failWrites = true;
    localStorage.setItem("default_template", JSON.stringify(defaultTemplate()));
    await mountApp();
    await vi.waitFor(() => expect(degradation()).toBeTruthy());
    expect(degradation()!.textContent).toContain("原始 localStorage");

    document.querySelector<HTMLButtonElement>(".topbar .menu-btn.locale-trigger")!.click();
    await settle();
    document.querySelector<HTMLButtonElement>('[data-language-option="en"]')!.click();
    await settle();
    expect(degradation()!.textContent).toContain("original localStorage");
    expect(degradation()!.textContent).not.toMatch(/[\u3400-\u9fff]/);
  });

  it("shows the short missing-IndexedDB notice in both languages without suggesting another browser", async () => {
    uninstallFakeIndexedDB();
    await mountApp();
    await vi.waitFor(() => expect(degradation()).toBeTruthy());
    expect(degradation()!.textContent).toContain("当前使用原有存储，空间有限。请先导出 JSON 备份，在同一浏览器和地址启用 IndexedDB 后重试。");
    expect(degradation()!.textContent).not.toMatch(/换.*浏览器/);

    document.querySelector<HTMLButtonElement>(".topbar .menu-btn.locale-trigger")!.click();
    await settle();
    document.querySelector<HTMLButtonElement>('[data-language-option="en"]')!.click();
    await settle();
    const english = degradation()!.textContent!;
    expect(english).toContain("Original storage is in use");
    expect(english).toContain("same browser and at the same address");
    expect(english).not.toContain("another browser");
    expect(english).not.toMatch(/[\u3400-\u9fff]/);
  });

  it("removes the stale degradation notice once a storage retry succeeds", async () => {
    localStorage.setItem("locale", "en");
    localStorage.setItem("default_template", JSON.stringify(defaultTemplate()));
    factory.failWrites = true;
    await mountApp();
    await vi.waitFor(() => expect(degradation()).toBeTruthy());
    expect(degradation()!.textContent).toContain("original localStorage");

    factory.failWrites = false;
    const retried = await LocalStoragePersistence.loadLabelsCoordinated();
    expect(retried.storageWarning).toBeUndefined();
    expect(LocalStoragePersistence.storageWarning()).toBeNull();
    expect(factory.meta().get(HYBRID_META_KEY)).toMatchObject({ state: "active" });
    await vi.waitFor(() => expect(degradation()).toBeNull());
  });
});

// Use visible entry points and inspect the committed records independently
// of the library cards. The real Fabric canvas and storage adapter run here.
const control = (selector: string) => document.querySelector<HTMLButtonElement>(selector);
const click = async (selector: string) => {
  const button = control(selector)!;
  expect(button, selector).toBeTruthy();
  expect(button.disabled, selector).toBe(false);
  expect(button.closest("[hidden],[inert]"), selector).toBeNull();
  button.focus();
  button.click();
  await settle();
};
const key = async (key: string, type = "keydown", repeat = false) => {
  const event = new KeyboardEvent(type, { key, code: key, repeat, bubbles: true, cancelable: true });
  (document.activeElement || document.body).dispatchEvent(event);
  await settle();
  return event.defaultPrevented;
};
// The Save and Library controls keep focus after closing. Exercise delayed
// writes against a real editing gesture only after returning to the canvas.
const focusCanvas = () => {
  const area = document.querySelector<HTMLElement>(".canvas-area")!;
  area.focus({ preventScroll: true });
  expect(document.activeElement).toBe(area);
};
const archives = () => [...factory.records()].filter(([id]) => id.startsWith("saved_label_"))
  .map(([id, raw]) => ({ id, raw: String(raw), doc: ExportedLabelTemplateSchema.parse(JSON.parse(String(raw))) }));
const top = () => canvas.getObjects()[0].top;
const guarded = () => !window.dispatchEvent(new Event("beforeunload", { cancelable: true }));
const expectDirty = (value: boolean) => {
  expect(!!control(".doc-state.dirty-status")).toBe(value);
  expect(guarded()).toBe(value);
};
const confirm = ".replace-dialog .replace-danger";
const cancel = ".replace-dialog .replace-secondary";
const save = ".save-button";
const submit = ".save-dialog .submit";
const library = ".topbar-menu .menu-btn:nth-child(2)";
const closeLibrary = ".library-modal .dialog-close";
const remove = ".card .del";
const undo = ".undo-cluster .icon-btn:first-child";
const redo = ".undo-cluster .icon-btn:last-child";
const newLabel = async () => {
  await click(".topbar-menu .menu-btn:first-child");
  await click("[data-create-label]");
};
const rectangle = async () => {
  await mountApp();
  await vi.waitFor(() => expect(control(save)?.disabled).toBe(false));
  await newLabel();
  await click('[data-category="shapes"]');
  await click('[data-tool="rect"]');
  expect(canvas.getActiveObject()?.type).toBe("rect");
  expectDirty(true);
  return top();
};
const setName = async (title: string) => {
  const input = document.querySelector<HTMLInputElement>(".save-dialog input[type=text]")!;
  input.value = title;
  input.dispatchEvent(new Event("input", { bubbles: true }));
  await settle();
};
const archive = async (title = "仓位标签") => {
  await click(save);
  await setName(title);
  await click(submit);
  await vi.waitFor(() => expect(control(submit)).toBeNull());
  expectDirty(false);
  return archives()[0];
};
const addRecords = hybrid.hybridAddRecords;
const pauseNewArchive = () => {
  let release!: () => void;
  const gate = new Promise<void>(resolve => { release = resolve; });
  let entered = false;
  vi.spyOn(hybrid, "hybridAddRecords").mockImplementationOnce(async makeRecords => {
    entered = true;
    await gate;
    return addRecords(makeRecords);
  });
  return async () => {
    expect(entered).toBe(true);
    release();
    await settle();
    await settle();
  };
};

const pauseLibraryLock = () => {
  let release!: () => void;
  const gate = new Promise<void>(resolve => { release = resolve; });
  const original = locks.request.bind(locks);
  const request = vi.spyOn(locks, "request").mockImplementationOnce((name, options, callback) => {
    expect(name).toBe("labeldesk-label-library");
    return original(name, options, async () => { await gate; return callback!(); });
  });
  return async () => {
    release();
    await settle();
    await settle();
    expect(request).toHaveBeenCalled();
    request.mockRestore();
  };
};

describe("Deleting a saved label", () => {
  it("requires a second action, returns focus on cancel and preserves the current document after deletion", async () => {
    const start = await rectangle();
    const original = await archive();
    const active = canvas.getActiveObject();
    const deletion = vi.spyOn(LocalStoragePersistence, "deleteLabel");
    await click(library);
    await click(remove);
    expect(deletion).not.toHaveBeenCalled();
    expect(archives()).toEqual([original]);
    expect(document.querySelectorAll(".editing-badge")).toHaveLength(2);
    expect(control(".delete-dialog")?.textContent).toContain("当前画布将保留，并标记为未保存。");
    expect(document.activeElement).toBe(control(cancel));
    expect(await key("Escape")).toBe(true);
    expect(document.activeElement).toBe(control(remove));
    expect(deletion).not.toHaveBeenCalled();
    await click(remove);
    await click(confirm);
    expect(deletion).toHaveBeenCalledExactlyOnceWith(original.id, original.raw);
    expect(archives()).toHaveLength(0);
    expect(document.activeElement).toBe(control(".library-modal .more-trigger"));
    expect(control(".saved-notice")).toBeNull();
    await click(closeLibrary);
    expectDirty(true);
    expect(top()).toBe(start);
    expect(canvas.getActiveObject()).toBe(active);
    await newLabel();
    await click(cancel);
    await click(save);
    expect(control(".save-dialog .copy")).toBeNull();
    expect(control(".save-dialog input")!.value).toBe(original.doc.title);
    await click(submit);
    expectDirty(false);
    const fresh = archives()[0];
    expect(fresh.id).not.toBe(original.id);
    expect(fresh.doc.canvas).toEqual(original.doc.canvas);
    await newLabel();
    await click(library);
    expect(control(".editing-badge")).toBeNull();
    await click(".card .thumb");
    expect(top()).toBe(start);
    await click(library);
    expect(control(".editing-badge")).toBeTruthy();
  });

  it("keeps undo, redo, cancelled and rejected saves protected even at the deleted position", async () => {
    const start = await rectangle();
    await archive();
    focusCanvas();
    await key("ArrowDown");
    await key("ArrowDown", "keyup");
    expect(top()).toBe(start + 1);
    await click(library);
    await click(remove);
    await click(confirm);
    await click(closeLibrary);
    await click(undo);
    expect(top()).toBe(start);
    expectDirty(true);
    await click(save);
    await click(".save-dialog .dialog-close");
    expectDirty(true);
    await click(redo);
    expect(top()).toBe(start + 1);
    expectDirty(true);
    factory.failWrites = true;
    await click(save);
    await click(submit);
    expect(control(".save-dialog [role=alert]")).toBeTruthy();
    expect(archives()).toHaveLength(0);
    expectDirty(true);
    factory.failWrites = false;
    await click(submit);
    expect(archives()[0].doc.canvas.objects[0].top).toBe(start + 1);
    expectDirty(false);
  });

  it("deletes only the inactive twin, then protects a deleted draft from a library switch", async () => {
    const start = await rectangle();
    const original = await archive();
    const twin = structuredClone(original.doc);
    twin.canvas.objects[0].top = start + 7;
    await LocalStoragePersistence.saveLabels([twin]);
    await click(library);
    expect(document.querySelectorAll(".card .editing-badge")).toHaveLength(1);
    await click(".card:not(:has(.editing-badge)) .del");
    expect(control(".delete-dialog .editing-badge")).toBeNull();
    expect(control(".delete-dialog")?.textContent).not.toContain("当前画布");
    await click(confirm);
    expect(archives()).toEqual([original]);
    expectDirty(false);
    expect(document.activeElement).toBe(control(".thumb"));
    await click(closeLibrary);
    await LocalStoragePersistence.saveLabels([twin]);
    await click(library);
    await click(".card:has(.editing-badge) .del");
    await click(confirm);
    expect(control(".editing-badge")).toBeNull();
    await click(".card .thumb");
    await click(cancel);
    expect(top()).toBe(start);
    expectDirty(true);
    await click(".card .thumb");
    await click(confirm);
    expect(top()).toBe(start + 7);
    expectDirty(false);
  });

  it.each(["remove", "replace"])("rejects a stale prompt after external %s and never adopts the new bytes", async mode => {
    const start = await rectangle();
    const original = await archive();
    await click(library);
    await click(remove);
    if (mode === "remove") await LocalStoragePersistence.deleteLabel(original.id, original.raw);
    else {
      const next = structuredClone(original.doc);
      next.title = "异页改写";
      await LocalStoragePersistence.replaceLabel(original.id, original.raw, next);
    }
    const other = archives();
    window.dispatchEvent(new StorageEvent("storage", {
      key: "labeldesk_hybrid_sync_v1", newValue: JSON.stringify({ section: "labels", source: "test-peer" }),
    }));
    await settle();
    expectDirty(true);
    expect(control(".editing-badge")).toBeNull();
    expect(control(".delete-dialog")?.textContent).toContain(original.doc.title);
    await click(confirm);
    expect(archives()).toEqual(other);
    expect(control(".library-modal [role=alert]")?.textContent).toContain(mode === "remove" ? "不存在" : "重新核对");
    await click(closeLibrary);
    expect(top()).toBe(start);
    await click(save);
    expect(control(".save-dialog .copy")).toBeNull();
    await click(submit);
    expectDirty(false);
    expect(archives()).toHaveLength(other.length + 1);
  });

  it.each(["read", "write"])("keeps both the record and the link on %s failure", async failure => {
    await rectangle();
    const original = await archive();
    await click(library);
    if (failure === "write") {
      factory.beforeWrite = i => i.action === "delete" ? new DOMException("denied", "AbortError") : undefined;
    } else {
      factory.beforeRead = i => i.key === original.id ? { error: new DOMException("denied", "UnknownError") } : undefined;
    }
    await click(remove);
    await click(confirm);
    expect(control(".library-modal [role=alert]")).toBeTruthy();
    expect(archives()).toEqual([original]);
    expect(control(".card .editing-badge")).toBeTruthy();
    factory.beforeRead = factory.beforeWrite = undefined;
    await click(closeLibrary);
    await click(save);
    expect(control(".save-dialog .copy")).toBeTruthy();
    expectDirty(false);
  });

  it("does not roll back protection when listing fails after deletion commits", async () => {
    await rectangle();
    const original = await archive();
    await click(library);
    factory.afterCommit = () => {
      if (!factory.records().has(original.id)) factory.beforeTransaction = () => new DOMException("list failed", "UnknownError");
    };
    await click(remove);
    await click(confirm);
    expect(archives()).toHaveLength(0);
    expect(control(".library-modal [role=alert]")?.textContent).toContain("归档已删除，但标签库刷新失败");
    expectDirty(true);
    factory.beforeTransaction = factory.afterCommit = undefined;
    await click(closeLibrary);
    await click(save);
    expect(control(".save-dialog .copy")).toBeNull();
  });

  it("reports a late delete failure outside the closed library and preserves the link for retry", async () => {
    await rectangle();
    const original = await archive();
    await click(library);
    const release = pauseLibraryLock();
    await click(remove);
    await click(confirm);
    await click(closeLibrary);
    factory.beforeWrite = i => i.action === "delete" ? new DOMException("denied", "AbortError") : undefined;
    await release();
    expect(control(".delete-failure")?.textContent).toContain("denied");
    expect(archives()).toEqual([original]);
    expectDirty(false);
    await click(".delete-failure button");
    await click(library);
    expect(control(".card .editing-badge")).toBeTruthy();
  });

  it.each(["write", "refresh"])("reports a delayed %s failure inside the reopened library without taking focus", async failure => {
    const start = await rectangle();
    const original = await archive();
    await click(library);
    const release = pauseLibraryLock();
    await click(remove);
    await click(confirm);
    await click(closeLibrary);
    await click(library);
    const input = document.querySelector<HTMLSelectElement>("#library-sort")!;
    input.focus();
    input.value = "title_asc";
    input.dispatchEvent(new Event("change", { bubbles: true }));
    if (failure === "write") {
      factory.beforeWrite = i => i.action === "delete" ? new DOMException("denied", "AbortError") : undefined;
    } else {
      factory.afterCommit = () => {
        if (!factory.records().has(original.id)) factory.beforeTransaction = () => new DOMException("list failed", "UnknownError");
      };
    }
    await release();
    const alerts = document.querySelectorAll(".library-modal .alerts [role=alert]");
    expect(alerts).toHaveLength(1);
    const message = alerts[0].textContent;
    expect(message).toContain(failure === "write" ? "无法删除已保存的标签" : "归档已删除，但标签库刷新失败");
    expect(message).toContain(failure === "write" ? "denied" : "list failed");
    expect(message).toContain(original.doc.title);
    expect(document.activeElement).toBe(input);
    expect(input.value).toBe("title_asc");
    expect(top()).toBe(start);
    expect(archives()).toEqual(failure === "write" ? [original] : []);
    expect(!!control(".card .editing-badge")).toBe(failure === "write");
    expectDirty(failure === "refresh");
    factory.beforeWrite = factory.afterCommit = factory.beforeTransaction = undefined;
    await click(closeLibrary);
    expect(control(".delete-failure")).toBeNull();
    await click(library);
    expect(control(".library-modal [role=alert]")).toBeNull();
    expect(!!control(".card .editing-badge")).toBe(failure === "write");
  });

  it("reports a failed list read after switching drafts without claiming the new library is empty", async () => {
    await rectangle();
    const original = await archive("First");
    await click(library);
    const release = pauseLibraryLock();
    await click(remove);
    await click(confirm);
    await click(closeLibrary);
    await newLabel();
    await click(confirm);
    await click('[data-category="shapes"]');
    await click('[data-tool="rect"]');
    await archive("Second");
    const fresh = archives().find(row => row.id !== original.id)!;
    expect(fresh.doc.title).toBe("Second");
    await click(library);
    const input = document.querySelector<HTMLSelectElement>("#library-sort")!;
    input.focus();
    input.value = "title_asc";
    input.dispatchEvent(new Event("change", { bubbles: true }));
    factory.afterCommit = () => {
      if (!factory.records().has(original.id)) factory.beforeTransaction = () => new DOMException("list unavailable", "UnknownError");
    };
    await release();
    factory.afterCommit = factory.beforeTransaction = undefined;
    const message = control(".library-modal .alerts [role=alert]")?.textContent;
    expect(message).toContain("list unavailable");
    expect(message).not.toMatch(/First|归档已删除/);
    expect(control(".library-modal .empty")).toBeNull();
    expect(document.activeElement).toBe(input);
    expect(input.value).toBe("title_asc");
    expect(archives()).toEqual([fresh]);
    expectDirty(false);
    await click(closeLibrary);
    await click(library);
    expect(control(".library-modal [role=alert]")).toBeNull();
    expect(control(".card:has(.editing-badge) .info b")?.textContent).toBe("Second");
  });

  it("does not detach the new copy when an older deletion completes", async () => {
    await rectangle();
    const original = await archive();
    await click(library);
    const release = pauseLibraryLock();
    await click(remove);
    await click(confirm);
    await click(closeLibrary);
    await click(save);
    await setName("Copy");
    await click(".save-dialog .copy");
    expect(archives()).toHaveLength(2);
    expectDirty(false);
    await release();
    const [copy] = archives();
    expect(copy.id).not.toBe(original.id);
    expect(copy.doc.title).toBe("Copy");
    expectDirty(false);
    await click(library);
    expect(control(".card .editing-badge")).toBeTruthy();
  });

  it.each(["copy", "copy with library reopened"])("adopts a later %s submitted during deletion even when deletion finishes first", async route => {
    const start = await rectangle();
    const original = await archive();
    await click(library);
    const deleted = pauseLibraryLock();
    await click(remove);
    await click(confirm);
    const saved = pauseNewArchive();
    await click(closeLibrary);
    await click(save);
    await setName("Fresh");
    await click(".save-dialog .copy");
    if (route !== "copy") {
      await click(".save-dialog .dialog-close");
      await click(library);
    }
    await deleted();
    expect(archives()).toHaveLength(0);
    expectDirty(true);
    await saved();
    const [fresh] = archives();
    expect(fresh.id).not.toBe(original.id);
    expect(fresh.doc.title).toBe("Fresh");
    expect(top()).toBe(start);
    expectDirty(false);
    expect(control(".doc-name")?.textContent).toContain("Fresh");
    if (route === "copy") await click(library);
    expect(control(".card .editing-badge")).toBeTruthy();
    await click(closeLibrary);
    await newLabel();
    expect(control(confirm)).toBeNull();
  });

  it("an older copy receipt cannot undo the user's later decision to delete the linked archive", async () => {
    await rectangle();
    await archive();
    const saved = pauseNewArchive();
    await click(save);
    await setName("Earlier");
    await click(".save-dialog .copy");
    await click(".save-dialog .dialog-close");
    await click(library);
    await click(remove);
    await click(confirm);
    expectDirty(true);
    await saved();
    expect(archives()[0].doc.title).toBe("Earlier");
    expectDirty(true);
    await click(closeLibrary);
    await click(save);
    expect(control(".save-dialog .copy")).toBeNull();
  });


  it("guards a pending removal and cannot transfer it to a replacement document", async () => {
    await rectangle();
    await archive();
    await click(library);
    const release = pauseLibraryLock();
    const deletion = vi.spyOn(LocalStoragePersistence, "deleteLabel");
    await click(remove);
    await click(confirm);
    expect(control(remove)?.disabled).toBe(true);
    expect(guarded()).toBe(true);
    await click(closeLibrary);
    await newLabel();
    await click(confirm);
    expectDirty(false);
    await release();
    expect(deletion).toHaveBeenCalledOnce();
    expect(archives()).toHaveLength(0);
    expectDirty(false);
    expect(canvas.getObjects()).toHaveLength(0);
  });
});

describe("Submitted library content and pending keyboard movement", () => {
  const notice = () => control(".saved-notice")?.textContent?.trim();
  const later = "已保存，后续修改尚未保存。";
  const down = (repeat = false) => {
    if (!repeat) focusCanvas();
    return key("ArrowDown", "keydown", repeat);
  };
  const releaseKey = () => key("ArrowDown", "keyup");
  const closeSave = ".save-dialog .dialog-close";
  const copy = ".save-dialog .copy";
  const waiting = async (exit: "Escape" | "close" = "Escape") => {
    const finish = pauseNewArchive();
    await click(save);
    await setName("A");
    await click(submit);
    if (exit === "Escape") {
      await key("Escape");
      await key("Escape", "keyup");
    } else await click(closeSave);
    expect(archives()).toHaveLength(0);
    expect(document.activeElement).toBe(control(save));
    return finish;
  };

  it.each(["Escape", "close"] as const)("keeps a pending write and the selection intact on the Save button after %s", async exit => {
    const a = await rectangle();
    const finish = await waiting(exit);
    const selected = canvas.getActiveObject();
    expect(selected).toBeTruthy();
    for (const k of ["ArrowDown", "ArrowLeft", "Delete", "Backspace"]) {
      expect(await key(k)).toBe(false);
      await key(k, "keyup");
      expect(document.activeElement).toBe(control(save));
      expect(canvas.getActiveObject()).toBe(selected);
      expect(top()).toBe(a);
    }
    await finish();
    expect(archives()[0].doc.canvas.objects[0].top).toBe(a);
    expectDirty(false);
    await down();
    await releaseKey();
    expect(top()).toBe(a + 1);
    expectDirty(true);
    await click(undo);
    expect(top()).toBe(a);
    expectDirty(false);
  });

  it.each(["Escape", "close"] as const)("protects B across a real A write after %s, then saves and reopens B", async exit => {
    const a = await rectangle();
    const finish = await waiting(exit);
    await down();
    expectDirty(true);
    await finish();
    const [stored] = archives();
    expect(stored.doc.canvas.objects[0].top).toBe(a);
    expect(top()).toBe(a + 1);
    expectDirty(true);
    expect(notice()).toBe(later);
    await releaseKey();
    expectDirty(true);
    expect(notice()).toBe(later);
    await newLabel();
    await click(cancel);
    await click(library);
    expect(control(".editing-badge")).toBeTruthy();
    await click(".card .thumb");
    await click(cancel);
    await click(closeLibrary);
    await click(undo);
    expect(top()).toBe(a);
    expectDirty(false);
    expect(notice()).not.toBe(later);
    await click(redo);
    expect(top()).toBe(a + 1);
    expectDirty(true);
    await click(save);
    await click(submit);
    await click(confirm);
    expectDirty(false);
    expect(notice()).toContain("已写入标签库 · A");
    expect(archives()[0].id).toBe(stored.id);
    expect(archives()[0].doc.canvas.objects[0].top).toBe(a + 1);
    await newLabel();
    await click(library);
    await click(".card .thumb");
    expect(top()).toBe(a + 1);
    expectDirty(false);
  });

  it.each(["receipt first", "keyup first", "blur first", "repeat", "reverse"])(
    "coalesces a series around the receipt (%s) without using an intermediate position as the baseline",
    async order => {
      const a = await rectangle();
      const finish = await waiting();
      if (order === "receipt first") await finish();
      await down();
      if (order === "keyup first") await releaseKey();
      if (order === "blur first") window.dispatchEvent(new Event("blur"));
      if (order !== "receipt first") await finish();
      expect(top()).toBe(a + 1);
      expectDirty(true);
      if (order === "repeat") {
        await down(true);
        await down(true);
      }
      if (order === "reverse") {
        await key("ArrowUp");
        expectDirty(false);
        await key("ArrowUp", "keydown", true);
      }
      await releaseKey();
      const end = a + (order === "repeat" ? 3 : order === "reverse" ? -1 : 1);
      expect(top()).toBe(end);
      expectDirty(true);
      await click(undo);
      expect(top()).toBe(a);
      expectDirty(false);
      await click(redo);
      expect(top()).toBe(end);
      expectDirty(true);
      expect(archives()[0].doc.canvas.objects[0].top).toBe(a);
    },
  );

  it.each([true, false])("keeps the redo branch on returning to A before the receipt: %s", async before => {
    const a = await rectangle();
    await click('[data-category="shapes"]');
    await click('[data-tool="circle"]');
    await click(undo);
    canvas.setActiveObject(canvas.getObjects()[0]);
    const finish = await waiting();
    await down();
    if (!before) await finish();
    await key("ArrowUp");
    if (before) await finish();
    await releaseKey();
    expect(top()).toBe(a);
    expectDirty(false);
    expect(notice()).not.toBe(later);
    await click(redo);
    expect(canvas.getObjects().map(o => o.type)).toEqual(["rect", "circle"]);
    expectDirty(true);
  });

  it("protects a clean draft immediately, commits on blur once and tolerates the lost keyup", async () => {
    const a = await rectangle();
    await archive();
    expect(notice()).toContain("仓位标签");
    await down();
    expectDirty(true);
    expect(notice()).toBeUndefined();
    await down(true);
    await down(true);
    window.dispatchEvent(new Event("blur"));
    await settle();
    window.dispatchEvent(new Event("focus"));
    await settle();
    expect(top()).toBe(a + 3);
    expectDirty(true);
    await newLabel();
    await click(cancel);
    await releaseKey();
    await click(undo);
    expect(top()).toBe(a);
    expectDirty(false);
    await click(redo);
    expect(top()).toBe(a + 3);
  });

  it.each([true, false])("keeps A protected when Save captured B midway and the key returned to A (early receipt: %s)", async early => {
    const a = await rectangle();
    control(".canvas-area")!.focus();
    await down();
    const finish = await waiting();
    if (early) await finish();
    focusCanvas();
    await key("ArrowUp");
    if (!early) await finish();
    await releaseKey();
    expect(archives()[0].doc.canvas.objects[0].top).toBe(a + 1);
    expect(top()).toBe(a);
    expectDirty(true);
    expect(notice()).toBe(early ? undefined : later);
    // Opening Save settles the first movement. Undo first returns to the saved position.
    await click(undo);
    expect(top()).toBe(a + 1);
    expectDirty(false);
    await click(undo);
    expect(top()).toBe(a);
    expectDirty(true);
    await click(undo);
    expect(canvas.getObjects()).toHaveLength(0);
    expectDirty(true);
  });

  it.each(["copy", "update", "update after checking library"])("tracks the actual committed %s and protects subsequent movement", async route => {
    const a = await rectangle();
    const original = await archive();
    await down();
    await releaseKey();
    if (route === "update after checking library") {
      await click(library);
      expect(control(".card .replace")).toBeNull();
      await click(closeLibrary);
    }
    await click(save);
    await setName("Submitted");
    if (route !== "copy") await click(submit);
    const finish = route === "copy" ? pauseNewArchive() : pauseLibraryLock();
    await click(route === "copy" ? copy : confirm);
    await click(closeSave);
    await down();
    await finish();
    await releaseKey();
    expectDirty(true);
    expect(top()).toBe(a + 2);
    expect(notice()).toBe(later);
    const saved = archives().find(row => route === "copy" ? row.id !== original.id : row.id === original.id)!;
    expect(saved.doc.canvas.objects[0].top).toBe(a + 1);
    if (route === "copy") expect(archives().find(row => row.id === original.id)).toEqual(original);
    await click(undo);
    expect(top()).toBe(a + 1);
    expectDirty(false);
    await click(redo);
    expectDirty(true);
    await click(save);
    expect(control(".save-dialog p")?.textContent).toContain(saved.doc.title);
  });

  it.each([true, false])("orders two in-flight forms by the latest successful submission (newer first: %s)", async newerFirst => {
    const a = await rectangle();
    const first = await waiting();
    await down();
    await releaseKey();
    await click(save);
    await setName("B");
    // Gates below delay real writes independently rather than resolving a fake save.
    const second = pauseNewArchive();
    await click(submit);
    if (newerFirst) await second();
    else await first();
    if (newerFirst) await first();
    else await second();
    const saved = archives();
    expect(saved.find(row => row.doc.title === "A")?.doc.canvas.objects[0].top).toBe(a);
    expect(saved.find(row => row.doc.title === "B")?.doc.canvas.objects[0].top).toBe(a + 1);
    expect(control(".doc-name")?.textContent).toContain("B");
    expect(notice()).toContain("已写入标签库 · B");
    expectDirty(false);
    await click(save);
    expect(control(".save-dialog p")?.textContent).toContain("B");
  });

  it("keeps normal update feedback after an exact return and never repeats it on later edits", async () => {
    const a = await rectangle();
    await archive();
    await click(save);
    await setName("Same");
    await click(submit);
    const finish = pauseLibraryLock();
    await click(confirm);
    await click(closeSave);
    await down();
    await key("ArrowUp");
    await finish();
    await releaseKey();
    expect(top()).toBe(a);
    expectDirty(false);
    expect(notice()).toContain("已写入标签库 · Same");
    expect(document.querySelectorAll(".saved-notice")).toHaveLength(1);
    await down();
    expect(notice()).toBeUndefined();
    await releaseKey();
    expectDirty(true);
  });

  it.each([false, true])("uses document coordinates for a delayed multiselect save (grouped: %s)", async grouped => {
    await rectangle();
    await click('[data-category="shapes"]');
    await click('[data-tool="circle"]');
    const shortcut = async (letter: string) => {
      control(".canvas-area")!.focus();
      document.activeElement!.dispatchEvent(new KeyboardEvent("keydown", {
        key: letter, ctrlKey: true, bubbles: true, cancelable: true,
      }));
      await settle();
    };
    await shortcut("a");
    expect(canvas.getActiveObjects()).toHaveLength(2);
    if (grouped) {
      await click('.edit-strip [data-edit="group"]');
      expect(canvas.getObjects()).toHaveLength(1);
    }
    const finish = await waiting();
    await down();
    await down(true);
    await finish();
    await releaseKey();
    const submitted = archives()[0].doc.canvas;
    expectDirty(true);
    await click(undo);
    expectDirty(false);
    expect(CanvasUtils.serializeCanvas(canvas)).toEqual(submitted);
    await click(redo);
    const moved = CanvasUtils.serializeCanvas(canvas);
    expect(moved.objects.map(item => item.top)).toEqual(submitted.objects.map(item => item.top + 2));
    expectDirty(true);
  });

  it("does not take a content or history snapshot on every repeated arrow key", async () => {
    const a = await rectangle();
    await archive();
    const serialize = vi.spyOn(CanvasUtils, "serializeCanvas");
    for (let i = 0; i < 10; i++) await down(i > 0);
    expect(top()).toBe(a + 10);
    expect(serialize.mock.calls.filter(([, mode]) => mode === "history" || mode === "content")).toHaveLength(0);
    await releaseKey();
    expect(serialize.mock.calls.filter(([, mode]) => mode === "history")).toHaveLength(1);
    await click(undo);
    expect(top()).toBe(a);
    expectDirty(false);
  });

  it("does not leak a delayed write failure or its retry form into a different document", async () => {
    await rectangle();
    const finish = await waiting();
    await newLabel();
    await click(confirm);
    factory.failWrites = true;
    await finish();
    factory.failWrites = false;
    expect(archives()).toHaveLength(0);
    expectDirty(false);
    expect(control(".save-failure")).toBeNull();
    await click(save);
    expect(control(".save-dialog input")?.value).toBe("");
    expect(control(".save-dialog [role=alert]")).toBeNull();
  });

  it.each(["return", "undo", "return before receipt"] as const)(
    "retires later-edit feedback independently from an omitted CSV on %s", async method => {
      const a = await rectangle();
      const original = await archive();
      const csv = { data: "name,sku\nA,1\nB,2" };
      await LocalStoragePersistence.saveLabels([{ ...original.doc, title: "Batch", csv }]);
      await newLabel();
      await click(library);
      await click(".card:has(.batch) .thumb");
      focusCanvas();
      document.activeElement!.dispatchEvent(new KeyboardEvent("keydown", {
        key: "a", ctrlKey: true, bubbles: true, cancelable: true,
      }));
      await settle();
      expect(canvas.getActiveObject()?.type).toBe("rect");
      expectDirty(false);
      await click(save);
      await setName("Paper only");
      await click(".save-dialog input[type=checkbox]");
      const finish = pauseNewArchive();
      await click(copy);
      await click(closeSave);
      await down();
      if (method === "return before receipt") await key("ArrowUp");
      await finish();
      const submitted = archives().find(row => row.doc.title === "Paper only")!;
      expect(submitted.doc.csv).toBeUndefined();
      expect(submitted.doc.canvas.objects[0].top).toBe(a);
      if (method !== "return before receipt") {
        expect(top()).toBe(a + 1);
        expect(notice()).toBe(later);
      }
      if (method === "return") await key("ArrowUp");
      await releaseKey();
      if (method === "undo") await click(undo);
      expect(top()).toBe(a);
      expectDirty(true);
      expect(notice()).not.toBe(later);
      await newLabel();
      await click(cancel);
      await click(save);
      await click(submit);
      await click(confirm);
      const resaved = archives().find(row => row.id === submitted.id)!;
      expect(resaved.doc.csv).toEqual(csv);
      expect(resaved.doc.canvas.objects[0].top).toBe(a);
      expectDirty(false);
    },
  );


  it("never transfers a delayed result to a new document or a newer form", async () => {
    await rectangle();
    const first = await waiting();
    await newLabel();
    await click(confirm);
    await click(save);
    await setName("New form");
    await first();
    expect(archives()[0].doc.title).toBe("A");
    expect(control(".save-dialog input")?.value).toBe("New form");
    expect(control(copy)).toBeNull();
    expect(notice()).toBeUndefined();
    expectDirty(false);
  });

  it("keeps the closed form's failure available and retries the live geometry", async () => {
    const a = await rectangle();
    const finish = await waiting();
    await down();
    factory.failWrites = true;
    await finish();
    expect(archives()).toHaveLength(0);
    expect(control(".save-failure")).toBeTruthy();
    expectDirty(true);
    expect(notice()).toBeUndefined();
    await releaseKey();
    factory.failWrites = false;
    await click(save);
    expect(control(".save-dialog input")?.value).toBe("A");
    expect(control(".save-dialog [role=alert]")).toBeTruthy();
    await click(submit);
    expect(archives()[0].doc.canvas.objects[0].top).toBe(a + 1);
    expect(control(".save-failure")).toBeNull();
    expectDirty(false);
  });
});
