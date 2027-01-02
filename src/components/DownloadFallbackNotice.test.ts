// @vitest-environment happy-dom
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { flushSync, tick } from "svelte";
import { createClassComponent } from "svelte/legacy";
import DownloadFallbackNotice from "./DownloadFallbackNotice.svelte";
import { downloadFallbackMessage, webSaveFailedMessage } from "$/locale/file_export";
import { notifyDownloadStarted, notifyWebSaveFailed } from "$/utils/download_notice";

let mounted: ReturnType<typeof createClassComponent> | undefined;

const notice = () => document.querySelector<HTMLElement>("[data-download-fallback-notice]");
const lateNotice = () => document.querySelector<HTMLElement>("[data-web-save-late-notice]");

const mountNotice = (locale: "zh_cn" | "en" = "zh_cn") => {
  mounted = createClassComponent({
    component: DownloadFallbackNotice,
    target: document.body,
    props: { locale },
  });
  flushSync();
};

beforeEach(() => {
  document.body.innerHTML = "";
});

afterEach(() => {
  mounted?.$destroy();
  mounted = undefined;
  vi.useRealTimers();
  vi.restoreAllMocks();
  document.body.innerHTML = "";
});

describe("desktop download fallback notice", () => {
  it("shows the live-language sentence without stealing focus and dismisses itself", async () => {
    vi.useFakeTimers();
    const button = document.createElement("button");
    button.textContent = "keep focus";
    document.body.append(button);
    button.focus();
    mountNotice("zh_cn");
    expect(notice()).toBeNull();

    notifyDownloadStarted();
    flushSync();
    await tick();
    expect(notice()?.textContent?.trim()).toBe("已发起下载，通常保存在“下载”文件夹。");
    expect(notice()?.textContent?.trim()).toBe(downloadFallbackMessage("zh_cn"));
    expect(notice()?.textContent).toContain("已发起下载");
    expect(notice()?.textContent).toContain("下载");
    expect(notice()?.textContent).not.toContain("浏览器");
    expect(notice()?.textContent).not.toContain("下载记录");
    expect(notice()?.getAttribute("role")).toBe("status");
    expect(notice()?.getAttribute("aria-live")).toBe("polite");
    expect(notice()?.getAttribute("aria-atomic")).toBe("true");
    expect(notice()?.getAttribute("lang")).toBe("zh-CN");
    expect(document.activeElement).toBe(button);

    mounted!.$set({ locale: "en" });
    flushSync();
    await tick();
    expect(notice()?.textContent?.trim()).toBe(
      "Download started. It is usually saved in the “Downloads” folder.",
    );
    expect(notice()?.textContent?.trim()).toBe(downloadFallbackMessage("en"));
    expect(notice()?.textContent).toContain("Download started");
    expect(notice()?.textContent).toContain("Downloads");
    expect(notice()?.textContent).not.toMatch(/history|browser/i);
    expect(notice()?.getAttribute("lang")).toBe("en");
    expect(document.activeElement).toBe(button);

    vi.advanceTimersByTime(8000);
    flushSync();
    await tick();
    expect(notice()).toBeNull();
    expect(document.activeElement).toBe(button);
  });

  it("never contains a command that could take focus", () => {
    mountNotice("zh_cn");
    notifyDownloadStarted();
    flushSync();
    expect(notice()).toBeTruthy();
    expect(notice()?.querySelector("button, a, input, select, textarea, [tabindex]")).toBeNull();
    notifyWebSaveFailed({ kind: "library-backup", title: "旧标签" }, "NotReadableError: lost");
    flushSync();
    expect(lateNotice()).toBeTruthy();
    expect(lateNotice()?.querySelector("button, a, input, select, textarea, [tabindex]")).toBeNull();
  });

  it("keeps a late chosen-location write failure visible as a live-language alert beside a download notice", async () => {
    vi.useFakeTimers();
    const button = document.createElement("button");
    button.textContent = "keep focus";
    document.body.append(button);
    button.focus();
    mountNotice("zh_cn");
    const subject = { kind: "label-json" as const, title: "旧标签" };
    const detail = "NotReadableError: network drive disconnected";

    notifyWebSaveFailed(subject, detail);
    flushSync();
    await tick();
    expect(lateNotice()?.textContent?.trim()).toBe(webSaveFailedMessage("zh_cn", subject, detail));
    expect(lateNotice()?.getAttribute("role")).toBe("alert");
    expect(lateNotice()?.getAttribute("aria-live")).toBe("assertive");
    expect(lateNotice()?.getAttribute("aria-atomic")).toBe("true");
    expect(lateNotice()?.getAttribute("lang")).toBe("zh-CN");
    expect(document.activeElement).toBe(button);

    // A normal download notice that starts immediately must not replace the
    // failure alert; both remain visible and dismiss on their own timers.
    notifyDownloadStarted();
    flushSync();
    await tick();
    expect(lateNotice()?.textContent?.trim()).toBe(webSaveFailedMessage("zh_cn", subject, detail));
    expect(notice()?.textContent?.trim()).toBe(downloadFallbackMessage("zh_cn"));
    expect(document.activeElement).toBe(button);

    mounted!.$set({ locale: "en" });
    flushSync();
    await tick();
    expect(lateNotice()?.textContent?.trim()).toBe(webSaveFailedMessage("en", subject, detail));
    expect(lateNotice()?.getAttribute("lang")).toBe("en");
    expect(document.activeElement).toBe(button);

    vi.advanceTimersByTime(8000);
    flushSync();
    await tick();
    expect(lateNotice()).toBeNull();
    expect(notice()).toBeNull();
    expect(document.activeElement).toBe(button);
  });
});
