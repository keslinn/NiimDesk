// @vitest-environment happy-dom
import { afterEach, expect, it } from "vitest";
import { flushSync, mount, unmount } from "svelte";
import BrowserWarnings from "./BrowserWarnings.svelte";
import { browserWarningText } from "$/locale/browser_warning";
import { dataDialogText } from "$/locale/data_dialog";
import { libraryText } from "$/locale/library";
import { topbarText } from "$/locale/topbar";

let component: ReturnType<typeof mount>;

const mountWarnings = (props: {
  noTransport: boolean;
  insecureContext: boolean;
  nativeHost?: boolean;
  canvasRead: "ok" | "modified" | "blocked";
  labels: typeof browserWarningText.zh_cn | typeof browserWarningText.en;
  lang: string;
}) => {
  component = mount(BrowserWarnings, { target: document.body, props: { nativeHost: false, ...props } });
  flushSync();
};

const warnings = () => [...document.querySelectorAll<HTMLElement>(".browser-warning")];
const dismiss = (warning: HTMLElement) => {
  warning.querySelector<HTMLButtonElement>("button")!.click();
  flushSync();
};

afterEach(() => {
  if (component) unmount(component);
  document.body.innerHTML = "";
});

it("shows nothing when the browser is supported and canvas reads are unchanged", () => {
  mountWarnings({ noTransport: false, insecureContext: false, canvasRead: "ok", labels: browserWarningText.zh_cn, lang: "zh-CN" });

  expect(warnings()).toHaveLength(0);
});

it("shows both Chinese notices and dismisses each one independently", () => {
  mountWarnings({ noTransport: true, insecureContext: false, canvasRead: "modified", labels: browserWarningText.zh_cn, lang: "zh-CN" });

  expect(warnings()).toHaveLength(2);
  const [transport, canvas] = warnings();
  expect(transport.getAttribute("role")).toBe("status");
  expect(transport.getAttribute("lang")).toBe("zh-CN");
  expect(transport.textContent).toContain("Web Bluetooth 或 Web Serial");
  expect(transport.textContent).toContain("仍可编辑和保存标签");
  expect(transport.querySelector("button")?.getAttribute("aria-label")).toBe("关闭不支持直连的提示");
  expect(transport.querySelector("button")?.getAttribute("type")).toBe("button");
  expect(canvas.textContent).toContain("预览、缩略图或打印结果");
  expect(canvas.textContent).toContain("仍可继续编辑和保存");
  expect(canvas.querySelector("button")?.getAttribute("aria-label")).toBe("关闭画布读取异常提示");

  dismiss(transport);
  expect(warnings()).toHaveLength(1);
  expect(warnings()[0].textContent).toContain("画布像素");

  dismiss(warnings()[0]);
  expect(warnings()).toHaveLength(0);
});

it("uses the English notices and describes a blocked read as unavailability", () => {
  mountWarnings({ noTransport: false, insecureContext: false, canvasRead: "blocked", labels: browserWarningText.en, lang: "en" });

  expect(warnings()).toHaveLength(1);
  const warning = warnings()[0];
  expect(warning.getAttribute("lang")).toBe("en");
  expect(warning.textContent).toContain("could not read the full test canvas");
  expect(warning.textContent).toContain("may be unavailable");
  expect(warning.textContent).toContain("still edit and save labels");
  expect(warning.querySelector("button")?.getAttribute("aria-label")).toBe("Dismiss canvas read blocked warning");
  expect(warning.querySelector("button")?.textContent?.trim()).toBe("Dismiss");
});

it("explains an untrusted address instead of blaming the browser in Chinese", () => {
  mountWarnings({ noTransport: true, insecureContext: true, canvasRead: "modified", labels: browserWarningText.zh_cn, lang: "zh-CN" });

  expect(warnings()).toHaveLength(2);
  const [transport, canvas] = warnings();
  expect(transport.getAttribute("role")).toBe("status");
  expect(transport.getAttribute("lang")).toBe("zh-CN");
  expect(transport.textContent).toContain("受信任的 HTTPS 地址");
  expect(transport.textContent).not.toContain("普通内网 HTTP");
  expect(transport.textContent).toContain("你仍可编辑和保存标签。");
  expect(transport.textContent).toContain("按需勾选批量数据和自定义字体");
  expect(transport.textContent).toContain("自定义字体");
  expect(transport.textContent).not.toContain("先保存或导出");
  expect(transport.textContent).not.toContain("共享");
  expect(transport.textContent).not.toContain("此浏览器不支持蓝牙或 USB 串口直连");
  expect(transport.querySelector("button")?.getAttribute("aria-label")).toBe("关闭需要受信任 HTTPS 地址的连接提示");
  // The canvas notice keeps its own cause and dismissal.
  expect(canvas.textContent).toContain("画布像素");

  dismiss(transport);
  expect(warnings()).toHaveLength(1);
  expect(warnings()[0].textContent).toContain("画布像素");
});

it("explains an untrusted address instead of blaming the browser in English", () => {
  mountWarnings({ noTransport: true, insecureContext: true, canvasRead: "ok", labels: browserWarningText.en, lang: "en" });

  expect(warnings()).toHaveLength(1);
  const warning = warnings()[0];
  expect(warning.getAttribute("lang")).toBe("en");
  expect(warning.textContent).toContain("trusted HTTPS address");
  expect(warning.textContent).not.toContain("plain intranet HTTP");
  expect(warning.textContent).toContain("You can still edit and save labels.");
  expect(warning.textContent).toContain("select any batch data and custom fonts you need");
  expect(warning.textContent).toContain("custom font");
  expect(warning.textContent).not.toContain("save or export it before switching");
  expect(warning.textContent).not.toContain("shared");
  expect(warning.textContent).not.toContain("This browser supports neither");
  expect(warning.querySelector("button")?.getAttribute("aria-label")).toBe("Dismiss trusted HTTPS connection notice");

  dismiss(warning);
  expect(warnings()).toHaveLength(0);
});

it("explains a native host without the Bluetooth plugin instead of blaming the browser", () => {
  mountWarnings({ noTransport: true, insecureContext: false, nativeHost: true, canvasRead: "ok", labels: browserWarningText.zh_cn, lang: "zh-CN" });

  const warning = warnings()[0];
  expect(warning.textContent).toContain("缺少可用的原生蓝牙组件");
  expect(warning.textContent).not.toContain("此浏览器不支持");
  expect(warning.querySelector("button")?.getAttribute("aria-label")).toBe("关闭缺少原生蓝牙组件的提示");

  unmount(component);
  document.body.innerHTML = "";
  mountWarnings({ noTransport: true, insecureContext: false, nativeHost: true, canvasRead: "ok", labels: browserWarningText.en, lang: "en" });

  const english = warnings()[0];
  expect(english.textContent).toContain("no usable native Bluetooth component");
  expect(english.textContent).not.toContain("This browser supports neither");
  expect(english.querySelector("button")?.getAttribute("aria-label")).toBe("Dismiss missing native Bluetooth component notice");
});

it.each(["zh_cn", "en"] as const)("uses real controls for optional data, fonts and current JSON (%s)", locale => {
  const labels = browserWarningText[locale];
  const library = libraryText[locale];
  mountWarnings({ noTransport: true, insecureContext: true, canvasRead: "ok", labels, lang: library.lang });
  const details = warnings()[0].querySelector("details")!;
  const summary = details.querySelector("summary")!;
  expect(summary.textContent).toBe(labels.keepLabel);
  expect(details.open).toBe(false);
  summary.click();
  expect(details.open).toBe(true);
  const steps = [...details.querySelectorAll("li")].map(li => li.textContent);
  expect(steps).toHaveLength(3);
  expect(steps[0]).toContain(topbarText[locale].data);
  expect(steps[0]).toContain(dataDialogText[locale].useCsv);
  expect(steps[0]).toContain("Excel");
  expect(steps[1]).toContain(library.title);
  expect(steps[1]).toMatch(/批量数据|batch data/);
  expect(steps[1]).toContain(`${library.exportCurrent} → ${library.exportJson}`);
  expect(steps[2]).toContain(library.importLabel);
  expect(details.textContent).toContain(labels.paperScope);
  summary.click();
  expect(details.open).toBe(false);
});

it.each([true, false])("omits transfer steps for capability warnings (native %s)", nativeHost => {
  mountWarnings({ noTransport: true, insecureContext: false, nativeHost, canvasRead: "ok", labels: browserWarningText.en, lang: "en" });
  expect(warnings()[0].querySelector("details")).toBeNull();
});
