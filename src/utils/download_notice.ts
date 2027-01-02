import type { ExportSubject } from "$/locale/file_export";

/**
 * One-shot notification used when a desktop browser export falls back to the
 * ordinary anchor download because the file picker is unavailable. Listeners
 * are deliberately not persisted as a store so a late mount never replays an
 * older download notice.
 */
type DownloadStartedListener = (sequence: number) => void;
export type WebSaveFailureNotice = { subject: ExportSubject; detail: string };
type WebSaveFailureListener = (sequence: number, notice: WebSaveFailureNotice) => void;

const listeners = new Set<DownloadStartedListener>();
let sequence = 0;
const failureListeners = new Set<WebSaveFailureListener>();
let failureSequence = 0;

export const subscribeDownloadStarted = (listener: DownloadStartedListener): (() => void) => {
  listeners.add(listener);
  return () => {
    listeners.delete(listener);
  };
};

export const notifyDownloadStarted = (): void => {
  sequence += 1;
  for (const listener of [...listeners]) {
    try {
      listener(sequence);
    } catch {
      // A notice listener must never break the download that already started.
    }
  }
};

/**
 * One-shot notification for a chosen-location write failure that finished
 * after its original library dialog was closed or replaced. The global alert
 * keeps that late failure visible without writing old state into a newer
 * dialog. Listeners stay ephemeral for the same reason as the download notice.
 */
export const subscribeWebSaveFailed = (listener: WebSaveFailureListener): (() => void) => {
  failureListeners.add(listener);
  return () => {
    failureListeners.delete(listener);
  };
};

export const notifyWebSaveFailed = (subject: ExportSubject, detail: string): void => {
  failureSequence += 1;
  const notice: WebSaveFailureNotice = { subject, detail };
  for (const listener of [...failureListeners]) {
    try {
      listener(failureSequence, notice);
    } catch {
      // A notice listener must never break the failed export report.
    }
  }
};
