import { Capacitor } from "@capacitor/core";
import { notifyDownloadStarted } from "./download_notice";

/**
 * Result of an export request. The browser path uses the native save picker
 * when available and otherwise keeps the original download, which only
 * reports that the download was started; a native host writes the same bytes
 * into its cache and hands the URI and filename to the system share sheet.
 * "shared" therefore means the sheet opened, never that the file was saved or
 * delivered by the chosen application.
 */
export type NativeExportOutcome =
  | { status: "shared" }
  | { status: "cancelled" }
  | { status: "unavailable" }
  | { status: "write-failed"; detail: string }
  | { status: "share-failed"; detail: string };

/** Results unique to saving through the desktop browser file picker. */
export type SaveFilePickerOutcome =
  | { status: "saved" }
  | { status: "save-cancelled" }
  | { status: "save-failed"; detail: string };

/** Original download/native routes used by every existing export. */
export type FileExportOutcome =
  | { status: "downloaded" }
  | NativeExportOutcome;

/** Outcomes of the four desktop library/editor save-picker entries. */
export type DesktopExportOutcome = FileExportOutcome | SaveFilePickerOutcome;

type FilesystemPlugin = {
  writeFile(options: {
    path: string;
    data: string;
    directory: string;
    recursive?: boolean;
  }): Promise<{ uri?: string }>;
};

type SharePlugin = {
  share(options: {
    title?: string;
    text?: string;
    url?: string;
    dialogTitle?: string;
  }): Promise<{ activityType?: string }>;
};

type NativeExportBridge =
  | { kind: "web" }
  | { kind: "unavailable" }
  | { kind: "native"; filesystem: FilesystemPlugin; share: SharePlugin };

/** Capacitor's Directory.Cache numeric-like enum value. */
const CACHE_DIRECTORY = "CACHE";

/**
 * Every native export gets its own directory below this one. The share sheet
 * reads the URI after the write resolves, and another export can start before
 * the receiver reads the first file. A per-export directory keeps an earlier
 * URI's bytes intact instead of overwriting them from a different entry.
 */
const CACHE_EXPORT_ROOT = "labeldesk-exports";

let exportCacheSequence = 0;

/** A path segment that is unique for this process and across reloads. */
const uniqueExportDirectory = (): string => {
  exportCacheSequence += 1;
  let random = "";
  try {
    const crypto = globalThis.crypto;
    if (typeof crypto?.randomUUID === "function") random = crypto.randomUUID();
  } catch {
    // Fall through to a time/random segment.
  }
  if (random === "") {
    random = `${Date.now().toString(36)}${Math.random().toString(36).slice(2, 10)}`;
  }
  return `${Date.now().toString(36)}-${exportCacheSequence.toString(36)}-${random}`;
};

/**
 * Capacitor's `Plugins` runtime map is populated by the first `registerPlugin`
 * call. Reusing an already registered proxy avoids the duplicate-registration
 * warning while still using the official bridge when the proxy is absent.
 */
const registeredPlugin = <T>(name: string): T => {
  const plugins = (Capacitor as unknown as { Plugins?: Record<string, unknown> }).Plugins;
  const existing = plugins?.[name];
  if (existing !== undefined) return existing as T;
  return Capacitor.registerPlugin<T>(name);
};

/**
 * Native file sharing requires both plugins to be registered by the host.
 * A web page always keeps the original download path; a native host that
 * omitted either plugin is reported as unavailable instead of silently
 * falling back to a download that its WebView may not deliver.
 */
const nativeExportBridge = (): NativeExportBridge => {
  let platform: string;
  try {
    platform = Capacitor.getPlatform();
  } catch {
    return { kind: "web" };
  }
  if (platform === "web") return { kind: "web" };

  try {
    if (
      !Capacitor.isPluginAvailable("Filesystem") ||
      !Capacitor.isPluginAvailable("Share")
    ) {
      return { kind: "unavailable" };
    }
  } catch {
    return { kind: "unavailable" };
  }

  return {
    kind: "native",
    filesystem: registeredPlugin<FilesystemPlugin>("Filesystem"),
    share: registeredPlugin<SharePlugin>("Share"),
  };
};

/**
 * The cache path must stay one filename. Employee titles may contain path
 * separators, controls or the special entries "." and ".."; none of those may
 * turn into directory traversal or a nested write. Ordinary Unicode, spaces
 * and the original extension are preserved.
 */
const safeNativeFilename = (filename: string, fallback = "export"): string => {
  const sanitize = (value: string): string => value.replace(/[/\\\x00-\x1f]/g, "_").trim();
  let name = sanitize(filename);
  if (name === "" || name === "." || name === "..") name = sanitize(fallback);
  if (name === "" || name === "." || name === "..") name = "export";
  return name;
};

const errorDetail = (error: unknown): string => {
  if (error instanceof Error) {
    const message = error.message || error.name || "Native error";
    return error.name && error.name !== "Error" && message !== error.name
      ? `${error.name}: ${message}`
      : message;
  }
  if (typeof error === "object" && error !== null) {
    const named = error as { name?: unknown; message?: unknown };
    const name = typeof named.name === "string" ? named.name : "";
    const message = typeof named.message === "string" ? named.message : "";
    if (name || message) {
      return name && name !== "Error" && message && message !== name
        ? `${name}: ${message}`
        : message || name;
    }
  }
  return String(error);
};

type SaveFilePickerOptions = {
  suggestedName: string;
  types: Array<{ accept: Record<string, string[]> }>;
};

type FileSystemWritableLike = {
  write(data: Blob | BufferSource | string): Promise<void>;
  close(): Promise<void>;
  abort?(): Promise<void>;
};

type FileSystemFileHandleLike = {
  createWritable(options?: { keepExistingData?: boolean }): Promise<FileSystemWritableLike>;
};

export type SaveFileSelection =
  | { kind: "handle"; handle: FileSystemFileHandleLike }
  | { kind: "cancelled" }
  | { kind: "unavailable" };

/**
 * A target chosen before the file bytes are ready. `download` means the
 * browser has no picker capability (or the picker could not be opened), so
 * the caller must keep its original anchor download. The picker is invoked
 * synchronously when this value is created so the browser still sees the
 * employee's click gesture.
 */
export type WebSaveTarget =
  | { kind: "download" }
  | { kind: "picker"; selection: Promise<SaveFileSelection> };

type PickerHost = {
  showSaveFilePicker?: (options: SaveFilePickerOptions) => Promise<FileSystemFileHandleLike>;
};

const pickerHost = (): { host: PickerHost; picker: NonNullable<PickerHost["showSaveFilePicker"]> } | undefined => {
  const scoped = (globalThis as { window?: unknown }).window;
  const host = (typeof scoped === "object" && scoped !== null ? scoped : globalThis) as PickerHost;
  try {
    const picker = host.showSaveFilePicker;
    return typeof picker === "function" ? { host, picker } : undefined;
  } catch {
    return undefined;
  }
};

const isAbortError = (error: unknown): boolean =>
  typeof error === "object" && error !== null &&
  (error as { name?: unknown }).name === "AbortError";

/**
 * Open the desktop save picker synchronously for one export. It must be
 * called directly from the click handler before any asynchronous library read,
 * image encoding or other await. Cancellation is returned as its own result so
 * callers never fall back to a second download.
 */
export const beginWebSaveFile = (
  filename: string,
  mime: string,
  extension: string,
): WebSaveTarget => {
  // Native hosts keep their cache/share route untouched. Checking the
  // platform alone avoids registering or touching Capacitor plugins early.
  let platform: string;
  try {
    platform = Capacitor.getPlatform();
  } catch {
    platform = "web";
  }
  if (platform !== "web") return { kind: "download" };
  const available = pickerHost();
  if (!available) return { kind: "download" };
  const options: SaveFilePickerOptions = {
    suggestedName: filename,
    types: [{ accept: { [mime]: [extension] } }],
  };
  try {
    const selected = available.picker.call(available.host, options);
    return {
      kind: "picker",
      selection: Promise.resolve(selected).then(
        (handle): SaveFileSelection => ({ kind: "handle", handle }),
        (error: unknown): SaveFileSelection =>
          isAbortError(error) ? { kind: "cancelled" } : { kind: "unavailable" },
      ),
    };
  } catch (error) {
    if (isAbortError(error)) {
      return { kind: "picker", selection: Promise.resolve({ kind: "cancelled" }) };
    }
    return { kind: "download" };
  }
};

const writeThroughHandle = async (
  handle: FileSystemFileHandleLike,
  blob: Blob,
): Promise<SaveFilePickerOutcome> => {
  let writable: FileSystemWritableLike | undefined;
  try {
    writable = await handle.createWritable();
    await writable.write(blob);
    await writable.close();
    return { status: "saved" };
  } catch (error) {
    if (writable && typeof writable.abort === "function") {
      try {
        await writable.abort();
      } catch {
        // Best effort: the original write/close failure is the reported cause.
      }
    }
    return { status: "save-failed", detail: errorDetail(error) };
  }
};

/**
 * Commit a prepared Blob to the pre-opened target. The original anchor
 * download is reused when no picker is available or it cannot be opened, and
 * its floating notice is emitted only after the click actually started it.
 * The unavailable path stays synchronous so existing download behavior is
 * preserved when the picker API is absent.
 */
export const commitWebSave = (
  target: WebSaveTarget,
  blob: Blob,
  fallbackDownload: () => void,
): { status: "downloaded" } | SaveFilePickerOutcome | Promise<{ status: "downloaded" } | SaveFilePickerOutcome> => {
  if (target.kind === "download") {
    fallbackDownload();
    notifyDownloadStarted();
    return { status: "downloaded" };
  }
  return (async () => {
    const selection = await target.selection;
    if (selection.kind === "cancelled") return { status: "save-cancelled" };
    if (selection.kind === "unavailable") {
      fallbackDownload();
      notifyDownloadStarted();
      return { status: "downloaded" };
    }
    return writeThroughHandle(selection.handle, blob);
  })();
};

/** The Share plugin rejects with "Share canceled" where cancellation is
 *  observable. Android may instead resolve with an empty activityType, which
 *  stays an ordinary "shared" result because it cannot be distinguished from
 *  a completed share; the UI wording never claims delivery either way. */
const isShareCancellation = (error: unknown): boolean =>
  /cancel/i.test(errorDetail(error));

const shareBase64 = async (
  bridge: Extract<NativeExportBridge, { kind: "native" }>,
  filename: string,
  base64Data: string,
): Promise<NativeExportOutcome> => {
  let uri: string;
  try {
    // Keep the employee-visible filename while isolating the bytes from every
    // other export; the returned URI, not an assumed path, is what we share.
    const path = `${CACHE_EXPORT_ROOT}/${uniqueExportDirectory()}/${filename}`;
    const result = await bridge.filesystem.writeFile({
      data: base64Data,
      path,
      directory: CACHE_DIRECTORY,
      recursive: true,
    });
    if (typeof result?.uri !== "string" || result.uri === "") {
      throw new Error("Filesystem did not return a file URI");
    }
    uri = result.uri;
  } catch (error) {
    return { status: "write-failed", detail: errorDetail(error) };
  }

  try {
    await bridge.share.share({
      title: filename,
      text: filename,
      url: uri,
    });
    return { status: "shared" };
  } catch (error) {
    return isShareCancellation(error)
      ? { status: "cancelled" }
      : { status: "share-failed", detail: errorDetail(error) };
  }
};

/**
 * Dispatch one base64 export. The web path remains synchronous and is
 * unchanged; the native path returns a promise so every caller can await the
 * cache write and share result before reporting anything to the employee.
 */
export const exportBase64 = (
  filename: string,
  mime: string,
  base64Data: string,
  fallbackFilename: string,
  webDownload: (filename: string, mime: string, base64Data: string) => void,
): FileExportOutcome | Promise<FileExportOutcome> => {
  const bridge = nativeExportBridge();
  if (bridge.kind === "web") {
    webDownload(filename, mime, base64Data);
    return { status: "downloaded" };
  }
  if (bridge.kind === "unavailable") {
    return { status: "unavailable" };
  }
  return shareBase64(bridge, safeNativeFilename(filename, fallbackFilename), base64Data);
};

/** Detect the route without exporting so the PNG path can keep its original
 *  web Blob download instead of re-encoding the image for the browser. */
export const nativeExportAvailability = (): NativeExportBridge["kind"] =>
  nativeExportBridge().kind;
