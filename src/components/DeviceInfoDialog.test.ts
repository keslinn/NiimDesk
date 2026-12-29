// @vitest-environment happy-dom
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { flushSync, tick } from "svelte";
import { createClassComponent } from "svelte/legacy";
import { AutoShutdownTime, LabelType, ResolutionClass, type PrinterInfo, type PrinterModelMeta, type RfidInfo } from "@mmote/niimbluelib";
import DeviceInfoDialog from "./DeviceInfoDialog.svelte";
import {
  connectionSessionRevision,
  connectionState,
  deviceInfoError,
  deviceInfoRefreshing,
  deviceInfoPaperStale,
  deviceSettingWrite,
  deviceSettings,
  deviceSettingsAttempted,
  deviceSettingsError,
  deviceSettingsReading,
  firmwareUpdate,
  heartbeatRunning,
  printerInfo,
  printerMeta,
  printerName,
  printState,
  readDeviceSettings,
  refreshDeviceInfo,
  resetPrinterDevice,
  rfidInfo,
  runFirmwareUpgrade,
  setDeviceAutoShutdownTime,
  setDeviceConnectionSound,
  setDevicePowerSound,
  startPrinterHeartbeat,
  stopPrinterHeartbeat,
} from "$/printer";
import { setPacketIntervalMs } from "$/utils/app_config_store";
import { DEFAULT_LABEL_PROPS } from "$/defaults";
import { FileUtils } from "$/utils/file_utils";
import { deviceInfoDialogText } from "$/locale/device_info";
import type { PaperSizePlan } from "$/utils/paper_size";

vi.mock("$/printer", async () => {
  const { writable } = await import("svelte/store");
  return {
    connectionSessionRevision: writable(0),
    connectionState: writable("connected"),
    deviceInfoError: writable(""),
    deviceInfoRefreshing: writable(false),
    deviceInfoPaperStale: writable(false),
    deviceSettingWrite: writable(undefined),
    deviceSettings: writable({}),
    deviceSettingsAttempted: writable(false),
    deviceSettingsError: writable(""),
    deviceSettingsReading: writable(false),
    firmwareUpdate: writable(undefined),
    heartbeat: writable(undefined),
    heartbeatRunning: writable(false),
    printerInfo: writable(undefined),
    printerMeta: writable(undefined),
    printerName: writable("Test printer"),
    printState: writable("idle"),
    rfidInfo: writable(undefined),
    readDeviceSettings: vi.fn(async () => true),
    refreshDeviceInfo: vi.fn(async () => true),
    resetPrinterDevice: vi.fn(async () => true),
    runFirmwareUpgrade: vi.fn(async () => true),
    setDeviceAutoShutdownTime: vi.fn(async () => true),
    setDeviceConnectionSound: vi.fn(async () => true),
    setDevicePowerSound: vi.fn(async () => true),
    startPrinterHeartbeat: vi.fn(() => true),
    stopPrinterHeartbeat: vi.fn(() => true),
  };
});

vi.mock("$/utils/app_config_store", async () => {
  const { writable } = await import("svelte/store");
  return {
    appConfig: writable({ fitMode: "stretch", iconListMode: "both", gridEnabled: false }),
    setPacketIntervalMs: vi.fn(),
  };
});

type DialogLabels = typeof deviceInfoDialogText.en | typeof deviceInfoDialogText.zh_cn;

const tag = (tagPresent: boolean, usedPaper = 0, allPaper = 5000): RfidInfo => ({
  tagPresent,
  uuid: "u",
  barCode: "b",
  serialNumber: "s",
  usedPaper,
  allPaper,
  consumablesType: LabelType.WithGaps,
});

const settle = async () => {
  await tick();
  await new Promise(resolve => setTimeout(resolve, 0));
  await tick();
};

let mounted: ReturnType<typeof createClassComponent> | undefined;

const mountDialog = (labels: DialogLabels = deviceInfoDialogText.zh_cn, applyResult = true) => {
  const onApplyPaperSize = vi.fn((_plan: PaperSizePlan) => applyResult);
  mounted = createClassComponent({
    component: DeviceInfoDialog,
    target: document.body,
    props: {
      open: true,
      onClose: vi.fn(),
      labelProps: DEFAULT_LABEL_PROPS,
      labels,
      onApplyPaperSize,
    },
  });
  flushSync();
  return { onApplyPaperSize };
};

const dialog = () => document.querySelector<HTMLElement>('[role="dialog"]');
const bodyText = () => dialog()?.textContent?.replace(/\s+/g, " ").trim() ?? "";
const group = () => document.querySelector<HTMLElement>('[role="group"]');
const button = (label: string) =>
  [...document.querySelectorAll<HTMLButtonElement>('[role="dialog"] button')]
    .find(item => item.textContent?.replace(/\s+/g, " ").trim() === label);

beforeEach(() => {
  document.body.innerHTML = "";
  connectionSessionRevision.set(0);
  connectionState.set("connected");
  deviceInfoError.set("");
  deviceInfoRefreshing.set(false);
  deviceInfoPaperStale.set(false);
  deviceSettingWrite.set(undefined);
  deviceSettings.set({});
  deviceSettingsAttempted.set(false);
  deviceSettingsError.set("");
  deviceSettingsReading.set(false);
  firmwareUpdate.set(undefined);
  heartbeatRunning.set(false);
  printerInfo.set(undefined);
  printerMeta.set(undefined);
  printerName.set("B1-车间");
  printState.set("idle");
  rfidInfo.set(undefined);
  vi.mocked(readDeviceSettings).mockClear();
  vi.mocked(refreshDeviceInfo).mockClear();
  vi.mocked(resetPrinterDevice).mockClear();
  vi.mocked(runFirmwareUpgrade).mockClear();
  vi.mocked(setDeviceAutoShutdownTime).mockClear();
  vi.mocked(setDeviceConnectionSound).mockClear();
  vi.mocked(setDevicePowerSound).mockClear();
  vi.mocked(startPrinterHeartbeat).mockClear();
  vi.mocked(stopPrinterHeartbeat).mockClear();
  vi.mocked(setPacketIntervalMs).mockClear();
});

afterEach(() => {
  mounted?.$destroy();
  mounted = undefined;
  vi.restoreAllMocks();
  vi.mocked(readDeviceSettings).mockClear();
  vi.mocked(refreshDeviceInfo).mockClear();
  document.body.innerHTML = "";
});

describe("DeviceInfoDialog language and proposal behaviour", () => {
  it("distinguishes unread, rejected and failed consumable reads in both languages without losing zero usage", async () => {
    const { onApplyPaperSize } = mountDialog();
    await settle();
    const value = (section: number, field: number) => dialog()!.querySelectorAll(".body > section")[section]
      .querySelectorAll("dd")[field].textContent?.trim();
    expect(value(1, 0)).toBe("尚未读取");
    expect(value(2, 0)).toBe("尚未读取");
    expect(value(3, 0)).toBe("尚未读取");
    rfidInfo.set({ labelRfidInfo: tag(true, 0, 50), readIssues: { paper: "unsupported", ribbonTag: "read-failed" } });
    await settle();
    expect(value(1, 2)).toBe("0 / 50");
    expect(value(1, 3)).toBe("设备不支持");
    expect(value(2, 0)).toBe("设备不支持");
    expect(value(3, 0)).toBe("读取失败，请刷新");
    expect(bodyText()).toContain("手动输入");
    expect(button("使用设备纸张尺寸")?.disabled).toBe(true);
    expect(button("刷新")?.disabled).toBe(false);
    mounted!.$set({ labels: deviceInfoDialogText.en });
    await settle();
    expect(value(2, 0)).toBe("Not supported by this device");
    expect(value(3, 1)).toBe("Read failed. Refresh to try again.");
    expect(bodyText()).toContain("manually");
    expect(refreshDeviceInfo).not.toHaveBeenCalled();
    rfidInfo.set({ readIssues: { labelTag: "read-failed", paper: "read-failed", ribbonTag: "unsupported" } });
    await settle();
    expect(value(1, 0)).toBe("Read failed. Refresh to try again.");
    expect(value(2, 0)).toBe("Read failed. Refresh to try again.");
    expect(value(3, 0)).toBe("Not supported by this device");
    rfidInfo.set(undefined);
    await settle();
    expect(value(2, 0)).toBe("Not read yet");
    expect(bodyText()).not.toContain("Not supported by this device");
    expect(onApplyPaperSize).not.toHaveBeenCalled();
  });

  it("re-enables a confirmed paper reading after refresh and clears an invalidated proposal", async () => {
    printerInfo.set({ resolutionClass: ResolutionClass.DPI203 } as PrinterInfo);
    rfidInfo.set({ readIssues: { paper: "unsupported", ribbonTag: "unsupported" } });
    const { onApplyPaperSize } = mountDialog();
    await settle();
    button("刷新")!.click();
    expect(refreshDeviceInfo).toHaveBeenCalledOnce();
    rfidInfo.set({ paperInfo: { valid: true, paperWidth: 50, paperHeight: 30 }, ribbonRfidInfo: tag(false) });
    await settle();
    expect(bodyText()).toContain("未检测到碳带 RFID 标签");
    expect(bodyText()).not.toContain("设备不支持");
    expect(button("使用设备纸张尺寸")?.disabled).toBe(false);
    button("使用设备纸张尺寸")!.click();
    await settle();
    expect(group()).not.toBeNull();
    rfidInfo.set({ readIssues: { paper: "read-failed" } });
    await settle();
    expect(group()).toBeNull();
    expect(button("使用设备纸张尺寸")?.disabled).toBe(true);
    expect(onApplyPaperSize).not.toHaveBeenCalled();
  });

  it("renders vendor-reported data verbatim and keeps zero distinct from missing values", async () => {
    printerMeta.set({ model: "B1" } as PrinterModelMeta);
    printerInfo.set({ hardwareVersion: "HW-1", softwareVersion: "FW-2" } as PrinterInfo);
    rfidInfo.set({
      labelRfidInfo: tag(true, 0, 5000),
      ribbonRfidInfo: tag(false, -1, -1),
      paperInfo: { valid: true, paperType: LabelType.WithGaps, paperWidth: 50, paperHeight: 30 },
    });
    mountDialog();
    await settle();

    expect(dialog()?.getAttribute("lang")).toBe("zh-CN");
    expect(dialog()?.getAttribute("aria-label")).toBe("设备信息");
    expect(document.querySelector(".x.dialog-close")?.getAttribute("aria-label")).toBe("关闭设备信息");
    expect(document.querySelector(".dialog-close")?.querySelector('svg[data-hugeicon="close"][aria-hidden="true"]')).toBeTruthy();
    const text = bodyText();
    expect(text).toContain("设备信息");
    expect(text).toContain("B1-车间");
    expect(text).toContain("B1");
    expect(text).toContain("HW-1");
    expect(text).toContain("FW-2");
    expect(text).toContain("0 / 5000");
    expect(text).toContain("50 × 30 mm");
    expect(text).toContain("未检测到碳带 RFID 标签");
    expect(document.querySelector('[aria-label="标签用量 0%"]')).not.toBeNull();
    // A reported zero is a value; a missing ribbon count stays unavailable.
    expect(text).toContain("不可用");
  });

  it("shows an absent RFID chip as such while keeping the valid paper reading", async () => {
    rfidInfo.set({
      labelRfidInfo: tag(false),
      ribbonRfidInfo: tag(false),
      paperInfo: { valid: true, paperType: LabelType.WithGaps, paperWidth: 40, paperHeight: 30 },
    });
    mountDialog();
    await settle();

    const text = bodyText();
    expect(text).toContain("未检测到纸卷 RFID 标签");
    expect(text).toContain("未检测到碳带 RFID 标签");
    // Neither row may read as "no label paper" or "no ribbon".
    expect(text).not.toContain("未检测到标签");
    // The separate paper reading is valid, so 40 × 30 mm stays visible.
    expect(text).toContain("40 × 30 mm");
    expect(text).toContain("间隙标签");

    mounted!.$set({ labels: deviceInfoDialogText.en });
    flushSync();
    await settle();
    const english = bodyText();
    expect(english).toContain("No label tag");
    expect(english).toContain("No ribbon tag");
    expect(english).toContain("40 × 30 mm");
    expect(vi.mocked(refreshDeviceInfo)).not.toHaveBeenCalled();
  });

  it("keeps the proposal across a language switch and applies only after confirmation", async () => {
    printerInfo.set({ resolutionClass: ResolutionClass.DPI203 } as PrinterInfo);
    rfidInfo.set({
      labelRfidInfo: tag(true, 10, 5000),
      paperInfo: { valid: true, paperType: LabelType.WithGaps, paperWidth: 50, paperHeight: 30 },
    });
    const { onApplyPaperSize } = mountDialog(deviceInfoDialogText.en);
    await settle();

    button("Use device paper size")!.click();
    flushSync();
    await settle();
    expect(group()?.getAttribute("aria-label")).toBe("Proposed paper size");
    expect(bodyText()).toContain("Apply");
    expect(bodyText()).toContain("400×240");

    // Switching language only re-renders; it must not refresh, reconnect,
    // clear the proposal or apply the size.
    mounted!.$set({ labels: deviceInfoDialogText.zh_cn });
    flushSync();
    await settle();
    expect(group()?.getAttribute("aria-label")).toBe("建议的纸张尺寸");
    expect(bodyText()).toContain("应用");
    expect(bodyText()).toContain("400×240");
    expect(onApplyPaperSize).not.toHaveBeenCalled();
    expect(vi.mocked(refreshDeviceInfo)).not.toHaveBeenCalled();

    button("应用尺寸")!.click();
    flushSync();
    await settle();
    expect(onApplyPaperSize).toHaveBeenCalledTimes(1);
    expect(onApplyPaperSize.mock.calls[0][0]).toMatchObject({
      width: 400,
      height: 240,
      dpmm: 8,
      dpi: 203,
    });
    expect(group()).toBeNull();
    expect(bodyText()).toContain("已应用 50.0 × 30.0 mm（400×240 px · 203 dpi）");
    expect(vi.mocked(refreshDeviceInfo)).not.toHaveBeenCalled();

    // The applied hint is presentation too and must follow the language.
    mounted!.$set({ labels: deviceInfoDialogText.en });
    flushSync();
    await settle();
    expect(bodyText()).toContain("Applied 50.0 × 30.0 mm (400×240 px · 203 dpi).");
  });

  it("re-renders source and conflict values in the new language", async () => {
    printerInfo.set({
      resolutionClass: ResolutionClass.DPI203,
      printheadWidth: 384,
      capabilities: { printheadDpi: 300, printheadWidth: 203 },
    } as PrinterInfo);
    printerMeta.set({ dpi: 300, model: "C1" } as PrinterModelMeta);
    rfidInfo.set({
      paperInfo: { valid: true, paperType: LabelType.WithGaps, paperWidth: 40, paperHeight: 12 },
    });
    mountDialog();
    await settle();
    button("使用设备纸张尺寸")!.click();
    flushSync();
    await settle();

    const conflictText = () => group()?.textContent?.replace(/\s+/g, " ") ?? "";
    expect(conflictText()).toContain("分辨率冲突");
    expect(conflictText()).toContain("打印头宽度冲突");
    expect(conflictText()).toContain("设备");
    expect(conflictText()).toContain("打印机能力");
    expect(conflictText()).toContain("本地型号资料");
    expect(conflictText()).toContain("203");
    expect(conflictText()).toContain("300");
    expect(conflictText()).toContain("384");

    mounted!.$set({ labels: deviceInfoDialogText.en });
    flushSync();
    await settle();
    expect(conflictText()).toContain("Resolution conflict");
    expect(conflictText()).toContain("Printhead width conflict");
    expect(conflictText()).toContain("203");
    expect(conflictText()).toContain("300");
    expect(conflictText()).toContain("384");
    expect(vi.mocked(refreshDeviceInfo)).not.toHaveBeenCalled();
  });

  it("localizes a rejected plan but shows the raw refresh failure verbatim", async () => {
    rfidInfo.set({
      paperInfo: { valid: false, paperType: LabelType.WithGaps, paperWidth: 40, paperHeight: 12 },
    });
    mountDialog();
    await settle();
    button("使用设备纸张尺寸")!.click();
    flushSync();
    await settle();
    expect(bodyText()).toContain("设备报告纸张信息无效。");

    mounted!.$set({ labels: deviceInfoDialogText.en });
    flushSync();
    await settle();
    expect(bodyText()).toContain("The device reports the paper information as invalid.");

    mounted!.$set({ labels: deviceInfoDialogText.zh_cn });
    flushSync();
    await settle();
    deviceInfoError.set("READ-FAILED-RAW");
    flushSync();
    await settle();
    expect(document.querySelector(".error-prefix")?.textContent).toBe("刷新失败");
    expect(document.querySelector(".raw-detail")?.textContent).toBe("READ-FAILED-RAW");

    mounted!.$set({ labels: deviceInfoDialogText.en });
    flushSync();
    await settle();
    expect(document.querySelector(".error-prefix")?.textContent).toBe("Refresh failed");
    expect(document.querySelector(".raw-detail")?.textContent).toBe("READ-FAILED-RAW");
  });

  it("invalidates a proposal on refresh or data changes and reports a failed apply", async () => {
    printerInfo.set({ resolutionClass: ResolutionClass.DPI203 } as PrinterInfo);
    rfidInfo.set({
      paperInfo: { valid: true, paperType: LabelType.WithGaps, paperWidth: 50, paperHeight: 30 },
    });
    mountDialog(deviceInfoDialogText.en);
    await settle();

    button("Use device paper size")!.click();
    flushSync();
    await settle();
    expect(group()).not.toBeNull();

    // A real refresh starts: the old proposal is invalidated.
    deviceInfoRefreshing.set(true);
    flushSync();
    await settle();
    expect(group()).toBeNull();

    deviceInfoRefreshing.set(false);
    flushSync();
    await settle();
    button("Use device paper size")!.click();
    flushSync();
    await settle();
    expect(group()).not.toBeNull();

    // New device data also invalidates the old proposal.
    rfidInfo.set({
      paperInfo: { valid: true, paperType: LabelType.Black, paperWidth: 50, paperHeight: 30 },
    });
    flushSync();
    await settle();
    expect(group()).toBeNull();
  });

  it("keeps a failed document update visible and does not pretend it applied", async () => {
    printerInfo.set({ resolutionClass: ResolutionClass.DPI203 } as PrinterInfo);
    rfidInfo.set({
      paperInfo: { valid: true, paperType: LabelType.WithGaps, paperWidth: 50, paperHeight: 30 },
    });
    const { onApplyPaperSize } = mountDialog(deviceInfoDialogText.en, false);
    await settle();
    button("Use device paper size")!.click();
    flushSync();
    await settle();
    button("Apply size")!.click();
    flushSync();
    await settle();

    expect(onApplyPaperSize).toHaveBeenCalledTimes(1);
    expect(bodyText()).toContain("The document could not be updated; it was left unchanged.");
    expect(bodyText()).not.toContain("Applied");
  });
});

describe("DeviceInfoDialog settings and advanced tools", () => {
  const settingsControls = () => ({
    power: document.querySelector<HTMLInputElement>("#device-power-sound")!,
    connection: document.querySelector<HTMLInputElement>("#device-connection-sound")!,
    shutdown: document.querySelector<HTMLSelectElement>("#device-auto-shutdown")!,
  });

  it("reads once on open and offers an explicit target before any value is known", async () => {
    mountDialog();
    await settle();

    expect(vi.mocked(readDeviceSettings)).toHaveBeenCalledTimes(1);
    const powerTarget = document.querySelector<HTMLSelectElement>("#device-power-sound-target")!;
    const connectionTarget = document.querySelector<HTMLSelectElement>("#device-connection-sound-target")!;
    const shutdown = document.querySelector<HTMLSelectElement>("#device-auto-shutdown")!;
    expect(powerTarget.disabled).toBe(false);
    expect(connectionTarget.disabled).toBe(false);
    expect(shutdown.disabled).toBe(false);
    expect(powerTarget.value).toBe("");
    expect(connectionTarget.value).toBe("");
    expect(shutdown.value).toBe("");
    expect(powerTarget.textContent).toContain("尚未从设备读取");
    expect(powerTarget.textContent).toContain("开");
    expect(powerTarget.textContent).toContain("关");

    deviceSettings.set({
      powerSound: true,
      connectionSound: false,
      autoShutdownTime: AutoShutdownTime.ShutdownTime3,
    });
    deviceSettingsAttempted.set(true);
    flushSync();
    await settle();

    const { power, connection } = settingsControls();
    expect(power.disabled).toBe(false);
    expect(power.checked).toBe(true);
    expect(connection.disabled).toBe(false);
    expect(connection.checked).toBe(false);
    expect(shutdown.disabled).toBe(false);
    expect(shutdown.value).toBe(String(AutoShutdownTime.ShutdownTime3));
    expect(bodyText()).toContain("45 / 60 分钟（视机型）");
    expect(bodyText()).toContain("以下值来自设备。");
  });

  it("sends explicit targets when one or more setting reads failed", async () => {
    deviceSettings.set({ connectionSound: true });
    deviceSettingsAttempted.set(true);
    deviceSettingsError.set("Feature not supported");
    mountDialog(deviceInfoDialogText.en);
    await settle();

    const powerTarget = document.querySelector<HTMLSelectElement>("#device-power-sound-target")!;
    const connection = document.querySelector<HTMLInputElement>("#device-connection-sound")!;
    const shutdown = document.querySelector<HTMLSelectElement>("#device-auto-shutdown")!;
    expect(powerTarget.disabled).toBe(false);
    expect(connection.disabled).toBe(false);
    expect(connection.checked).toBe(true);
    expect(shutdown.disabled).toBe(false);
    expect(shutdown.value).toBe("");
    expect(bodyText()).toContain("Some values were not read from the device");
    expect(bodyText()).toContain("Not read from the device");

    powerTarget.value = "on";
    powerTarget.dispatchEvent(new Event("change", { bubbles: true }));
    await settle();
    expect(vi.mocked(setDevicePowerSound)).toHaveBeenCalledTimes(1);
    expect(vi.mocked(setDevicePowerSound)).toHaveBeenCalledWith(true);

    shutdown.value = String(AutoShutdownTime.ShutdownTime4);
    shutdown.dispatchEvent(new Event("change", { bubbles: true }));
    await settle();
    expect(vi.mocked(setDeviceAutoShutdownTime)).toHaveBeenCalledWith(AutoShutdownTime.ShutdownTime4);

    // A refused write returns the selector to the unknown placeholder instead
    // of guessing the previous device state.
    vi.mocked(setDevicePowerSound).mockResolvedValueOnce(false);
    powerTarget.value = "off";
    powerTarget.dispatchEvent(new Event("change", { bubbles: true }));
    await settle();
    expect(vi.mocked(setDevicePowerSound)).toHaveBeenLastCalledWith(false);
    expect(powerTarget.value).toBe("");
  });

  it("keeps an unconfirmed shutdown value unknown instead of restoring the stale value", async () => {
    deviceSettings.set({ autoShutdownTime: AutoShutdownTime.ShutdownTime3 });
    deviceSettingsAttempted.set(true);
    mountDialog();
    await settle();

    const shutdown = document.querySelector<HTMLSelectElement>("#device-auto-shutdown")!;
    expect(shutdown.value).toBe(String(AutoShutdownTime.ShutdownTime3));

    // The device applied step 4 but its acknowledgement was lost. printer.ts
    // drops the unproven value; the selector must follow that unknown state
    // instead of re-applying the value captured before the write.
    vi.mocked(setDeviceAutoShutdownTime).mockImplementationOnce(async () => {
      deviceSettings.update(settings => {
        const next = { ...settings };
        delete next.autoShutdownTime;
        return next;
      });
      deviceSettingWrite.set({
        field: "autoShutdownTime",
        state: "unconfirmed",
        detail: "Timeout waiting response",
      });
      return false;
    });

    shutdown.value = String(AutoShutdownTime.ShutdownTime4);
    shutdown.dispatchEvent(new Event("change", { bubbles: true }));
    await settle();

    expect(vi.mocked(setDeviceAutoShutdownTime)).toHaveBeenLastCalledWith(AutoShutdownTime.ShutdownTime4);
    expect(shutdown.value).toBe("");
    expect(shutdown.disabled).toBe(false);
    expect(bodyText()).toContain("设置结果未确认");

    // A language switch only re-renders; it must not resurrect the old value.
    mounted!.$set({ labels: deviceInfoDialogText.en });
    flushSync();
    await settle();
    expect(document.querySelector<HTMLSelectElement>("#device-auto-shutdown")!.value).toBe("");
    expect(bodyText()).toContain("The setting result is unconfirmed");
  });

  it("restores a refused value but never lets a late result replace newer state", async () => {
    deviceSettings.set({
      powerSound: true,
      connectionSound: true,
      autoShutdownTime: AutoShutdownTime.ShutdownTime3,
    });
    deviceSettingsAttempted.set(true);
    mountDialog(deviceInfoDialogText.en);
    await settle();

    const shutdown = document.querySelector<HTMLSelectElement>("#device-auto-shutdown")!;
    // A definitive refusal leaves the proven value in place, so the rejected
    // selection must snap back to it.
    vi.mocked(setDeviceAutoShutdownTime).mockResolvedValueOnce(false);
    shutdown.value = String(AutoShutdownTime.ShutdownTime4);
    shutdown.dispatchEvent(new Event("change", { bubbles: true }));
    await settle();
    expect(shutdown.value).toBe(String(AutoShutdownTime.ShutdownTime3));

    // A write from the old session is still pending when the replacement
    // session proves a different value. Its late refusal must not overwrite it.
    let finishShutdown!: (applied: boolean) => void;
    vi.mocked(setDeviceAutoShutdownTime).mockImplementationOnce(
      () => new Promise<boolean>(resolve => { finishShutdown = resolve; }),
    );
    shutdown.value = String(AutoShutdownTime.ShutdownTime4);
    shutdown.dispatchEvent(new Event("change", { bubbles: true }));
    await tick();
    deviceSettings.set({ powerSound: true, connectionSound: true, autoShutdownTime: AutoShutdownTime.ShutdownTime2 });
    flushSync();
    await settle();
    finishShutdown(false);
    await settle();
    expect(shutdown.value).toBe(String(AutoShutdownTime.ShutdownTime2));

    let finishPower!: (applied: boolean) => void;
    vi.mocked(setDevicePowerSound).mockImplementationOnce(
      () => new Promise<boolean>(resolve => { finishPower = resolve; }),
    );
    const power = document.querySelector<HTMLInputElement>("#device-power-sound")!;
    power.checked = false;
    power.dispatchEvent(new Event("change", { bubbles: true }));
    await tick();
    deviceSettings.set({ powerSound: false, connectionSound: true, autoShutdownTime: AutoShutdownTime.ShutdownTime2 });
    flushSync();
    await settle();
    finishPower(false);
    await settle();
    expect(document.querySelector<HTMLInputElement>("#device-power-sound")!.checked).toBe(false);

    let finishConnection!: (applied: boolean) => void;
    vi.mocked(setDeviceConnectionSound).mockImplementationOnce(
      () => new Promise<boolean>(resolve => { finishConnection = resolve; }),
    );
    const connection = document.querySelector<HTMLInputElement>("#device-connection-sound")!;
    connection.checked = false;
    connection.dispatchEvent(new Event("change", { bubbles: true }));
    await tick();
    deviceSettings.set({ powerSound: false, connectionSound: false, autoShutdownTime: AutoShutdownTime.ShutdownTime2 });
    flushSync();
    await settle();
    finishConnection(false);
    await settle();
    expect(document.querySelector<HTMLInputElement>("#device-connection-sound")!.checked).toBe(false);

    // An explicit refusal leaves the proven checkbox value in place, so the
    // rejected toggle snaps back to it.
    vi.mocked(setDevicePowerSound).mockResolvedValueOnce(false);
    const refusedPower = document.querySelector<HTMLInputElement>("#device-power-sound")!;
    refusedPower.checked = true;
    refusedPower.dispatchEvent(new Event("change", { bubbles: true }));
    await settle();
    expect(refusedPower.checked).toBe(false);
  });

  it("sends the selected sound and shutdown values through the settings actions", async () => {
    deviceSettings.set({
      powerSound: true,
      connectionSound: true,
      autoShutdownTime: AutoShutdownTime.ShutdownTime1,
    });
    deviceSettingsAttempted.set(true);
    mountDialog(deviceInfoDialogText.en);
    await settle();

    const { power, connection, shutdown } = settingsControls();
    power.checked = false;
    power.dispatchEvent(new Event("change", { bubbles: true }));
    await settle();
    expect(vi.mocked(setDevicePowerSound)).toHaveBeenCalledWith(false);

    connection.checked = false;
    connection.dispatchEvent(new Event("change", { bubbles: true }));
    await settle();
    expect(vi.mocked(setDeviceConnectionSound)).toHaveBeenCalledWith(false);

    shutdown.value = String(AutoShutdownTime.ShutdownTime4);
    shutdown.dispatchEvent(new Event("change", { bubbles: true }));
    await settle();
    expect(vi.mocked(setDeviceAutoShutdownTime)).toHaveBeenCalledWith(AutoShutdownTime.ShutdownTime4);
    expect(bodyText()).toContain("60 min / never (depending on model)");
  });

  it("keeps controls out of service while printing", async () => {
    deviceSettings.set({
      powerSound: true,
      connectionSound: true,
      autoShutdownTime: AutoShutdownTime.ShutdownTime2,
    });
    deviceSettingsAttempted.set(true);
    mountDialog();
    await settle();
    printState.set("printing");
    flushSync();
    await settle();

    const { power, connection, shutdown } = settingsControls();
    expect(power.disabled).toBe(true);
    expect(connection.disabled).toBe(true);
    expect(shutdown.disabled).toBe(true);
    expect(bodyText()).toContain("打印期间无法读取或更改设置");
    expect(button("重新读取")!.disabled).toBe(true);
    expect(button("刷新")!.disabled).toBe(true);
  });

  it("keeps focus inside the dialog when printing disables the focused setting", async () => {
    deviceSettings.set({
      powerSound: true,
      connectionSound: true,
      autoShutdownTime: AutoShutdownTime.ShutdownTime2,
    });
    deviceSettingsAttempted.set(true);
    mountDialog();
    await settle();

    const power = document.querySelector<HTMLInputElement>("#device-power-sound")!;
    power.focus();
    flushSync();
    expect(document.activeElement).toBe(power);

    printState.set("printing");
    flushSync();
    await settle();
    expect(power.disabled).toBe(true);
    expect(document.activeElement).toBe(document.querySelector(".x"));
    expect(document.activeElement?.closest('[role="dialog"]')).not.toBeNull();
  });

  it("shows raw JSON, heartbeat state, reset and the interval reset in advanced tools", async () => {
    printerInfo.set({ hardwareVersion: "HW-RAW" } as PrinterInfo);
    rfidInfo.set({ labelRfidInfo: tag(true) });
    heartbeatRunning.set(true);
    mountDialog(deviceInfoDialogText.en);
    await settle();

    button("Show advanced tools")!.click();
    flushSync();
    await settle();

    expect(button("Hide advanced tools")).not.toBeNull();
    expect(bodyText()).toContain("Heartbeat");
    expect(bodyText()).toContain("Running");
    expect(document.querySelector<HTMLTextAreaElement>('[aria-label="Printer info JSON"]')?.value)
      .toContain('"hardwareVersion": "HW-RAW"');
    expect(document.querySelector<HTMLTextAreaElement>('[aria-label="RFID info JSON"]')?.value)
      .toContain('"tagPresent": true');
    expect(document.querySelector('[aria-label="Built-in model information JSON"]')).not.toBeNull();

    printerInfo.set({ hardwareVersion: "HW-UPDATED" } as PrinterInfo);
    flushSync();
    await settle();
    expect(document.querySelector<HTMLTextAreaElement>('[aria-label="Printer info JSON"]')?.value)
      .toContain('"hardwareVersion": "HW-UPDATED"');

    button("Stop heartbeat")!.click();
    flushSync();
    await settle();
    expect(vi.mocked(stopPrinterHeartbeat)).toHaveBeenCalledTimes(1);

    const interval = document.querySelector<HTMLInputElement>('input[aria-label="Packet interval"]')!;
    expect(interval.placeholder).toBe("10");
    interval.value = "25";
    interval.dispatchEvent(new Event("change", { bubbles: true }));
    flushSync();
    await settle();
    expect(vi.mocked(setPacketIntervalMs)).toHaveBeenCalledWith(25);

    button("Reset")!.click();
    flushSync();
    await settle();
    expect(vi.mocked(setPacketIntervalMs)).toHaveBeenLastCalledWith(undefined);

    button("Reset printer settings")!.click();
    flushSync();
    await settle();
    expect(vi.mocked(resetPrinterDevice)).toHaveBeenCalledTimes(1);
  });

  it("renders setting failures and reset completion in either language", async () => {
    mountDialog();
    await settle();

    deviceSettingsError.set("READ-RAW");
    deviceSettingWrite.set({ field: "powerSound", state: "failed", detail: "WRITE-RAW" });
    flushSync();
    await settle();
    expect(bodyText()).toContain("读取设置失败：READ-RAW");
    expect(bodyText()).toContain("设备已明确拒绝，设置未更改：WRITE-RAW");
    expect(bodyText()).not.toContain("已保存");

    mounted!.$set({ labels: deviceInfoDialogText.en });
    flushSync();
    await settle();
    expect(bodyText()).toContain("Could not read settings: READ-RAW");
    expect(bodyText()).toContain("The device refused the change; the setting was not changed: WRITE-RAW");

    deviceSettingWrite.set({
      field: "powerSound",
      state: "unconfirmed",
      detail: "Timeout waiting response (waited for 44)",
    });
    flushSync();
    await settle();
    expect(bodyText()).toContain(
      "The setting result is unconfirmed. The printer may have applied it; read the settings again to check the actual value",
    );
    expect(bodyText()).toContain("Timeout waiting response");
    expect(bodyText()).not.toContain("The device refused the change");

    mounted!.$set({ labels: deviceInfoDialogText.zh_cn });
    flushSync();
    await settle();
    expect(bodyText()).toContain("设置结果未确认。设备可能已执行");
    expect(bodyText()).toContain("重新读取设置确认实际值");

    mounted!.$set({ labels: deviceInfoDialogText.en });
    flushSync();
    await settle();
    deviceSettingsError.set("");
    deviceSettingWrite.set({ field: "reset", state: "saved" });
    flushSync();
    await settle();
    expect(bodyText()).toContain("Reset command confirmed.");

    deviceSettingWrite.set({ field: "reset", state: "failed", detail: "RESET-RAW" });
    flushSync();
    await settle();
    expect(bodyText()).toContain("The device refused the reset; the settings were not changed: RESET-RAW");

    deviceSettingWrite.set({
      field: "reset",
      state: "unconfirmed",
      detail: "Timeout waiting response (waited for 56)",
    });
    flushSync();
    await settle();
    expect(bodyText()).toContain("The reset result is unconfirmed. The printer may have reset its settings");
    expect(bodyText()).not.toContain("The device refused the reset");
  });
});
describe("DeviceInfoDialog firmware update", () => {
  const firmwareBytes = (version = 105, length = 0x1c) => {
    const bytes = new Uint8Array(length);
    bytes[0] = 0x18;
    bytes[0x14] = version & 0xff;
    bytes[0x15] = (version >> 8) & 0xff;
    return bytes;
  };

  const fakeFile = (bytes: Uint8Array, name: string) => ({
    name,
    size: bytes.byteLength,
    arrayBuffer: async () => bytes.slice().buffer,
  }) as unknown as File;

  /** A file whose bytes are released by the test, like a slow disk read. */
  const deferredFile = (bytes: Uint8Array, name: string) => {
    let release!: () => void;
    let fail!: (reason: unknown) => void;
    const read = new Promise<ArrayBuffer>((resolve, reject) => {
      release = () => resolve(bytes.slice().buffer);
      fail = reject;
    });
    return {
      file: { name, size: bytes.byteLength, arrayBuffer: () => read } as unknown as File,
      release,
      fail,
    };
  };

  const chooseFile = async (bytes: Uint8Array, name = "firmware.bin") => {
    vi.spyOn(FileUtils, "pickFileAsync").mockResolvedValueOnce(
      [fakeFile(bytes, name)] as unknown as FileList,
    );
    button("Choose .bin file")!.click();
    flushSync();
    await settle();
  };

  const openAdvanced = async () => {
    button("Show advanced tools")!.click();
    flushSync();
    await settle();
  };

  const versionInput = () =>
    document.querySelector<HTMLInputElement>("#device-firmware-version")!;

  it("reads the header version first, falls back to the file name and rejects invalid manual input", async () => {
    mountDialog(deviceInfoDialogText.en);
    await settle();
    // The updater belongs to the advanced tools, not the normal device view.
    expect(button("Choose .bin file")).toBeUndefined();

    await openAdvanced();
    expect(button("Choose .bin file")).not.toBeUndefined();
    await chooseFile(firmwareBytes(105), "firmware.bin");
    expect(versionInput().value).toBe("1.05");
    expect(bodyText()).toContain("Version read from the firmware header");

    await chooseFile(Uint8Array.from([1, 2, 3]), "B1-fw-2.03-2026.bin");
    expect(versionInput().value).toBe("2.03");
    expect(bodyText()).toContain("Version read from the file name");

    versionInput().value = "1.256";
    versionInput().dispatchEvent(new Event("input", { bubbles: true }));
    flushSync();
    await settle();
    expect(bodyText()).toContain("both parts between 0 and 255");
    expect(button("Start update")!.disabled).toBe(true);

    versionInput().value = "1.10";
    versionInput().dispatchEvent(new Event("input", { bubbles: true }));
    flushSync();
    await settle();
    expect(bodyText()).toContain("The version you entered will be sent.");
    expect(button("Start update")!.disabled).toBe(false);
  });

  it("only sends after an explicit device/file/version confirmation and ignores a double click", async () => {
    mountDialog(deviceInfoDialogText.en);
    await settle();
    await openAdvanced();
    await chooseFile(Uint8Array.from([1, 2, 3]), "B1-fw-2.03-2026.bin");

    button("Start update")!.click();
    flushSync();
    await settle();
    const warning = group()?.textContent?.replace(/\s+/g, " ") ?? "";
    expect(warning).toContain("B1-车间");
    expect(warning).toContain("B1-fw-2.03-2026.bin");
    expect(warning).toContain("2.03");
    expect(vi.mocked(runFirmwareUpgrade)).not.toHaveBeenCalled();

    button("Cancel")!.click();
    flushSync();
    await settle();
    expect(group()).toBeNull();
    expect(vi.mocked(runFirmwareUpgrade)).not.toHaveBeenCalled();

    let finish!: (completed: boolean) => void;
    vi.mocked(runFirmwareUpgrade).mockImplementationOnce(
      () => new Promise<boolean>(resolve => { finish = resolve; }),
    );
    button("Start update")!.click();
    flushSync();
    await settle();
    const confirm = button("Confirm update")!;
    confirm.click();
    confirm.click();
    await settle();
    expect(vi.mocked(runFirmwareUpgrade)).toHaveBeenCalledTimes(1);
    const [sentData, sentVersion] = vi.mocked(runFirmwareUpgrade).mock.calls[0];
    expect([...sentData]).toEqual([1, 2, 3]);
    expect(sentVersion).toBe("2.03");

    finish(true);
    await settle();
    expect(vi.mocked(runFirmwareUpgrade)).toHaveBeenCalledTimes(1);
  });

  it("keeps Confirmation focus away from a keyboard activation that is still held", async () => {
    mountDialog(deviceInfoDialogText.en);
    await settle();
    await openAdvanced();
    await chooseFile(Uint8Array.from([1, 2, 3]), "B1-fw-2.03-2026.bin");

    const start = button("Start update")!;
    start.focus();
    expect(document.activeElement).toBe(start);

    // Chromium activates a button on Enter keydown. The physical key stays
    // down and auto-repeats; the warning must not hand focus to Confirm
    // before that key is released.
    start.dispatchEvent(new KeyboardEvent("keydown", { key: "Enter", bubbles: true, cancelable: true }));
    start.dispatchEvent(new MouseEvent("click", { bubbles: true, detail: 0 }));
    flushSync();
    await settle();

    const warning = group()!;
    expect(warning).not.toBeNull();
    // Focus stays on the warning, not on the destructive action.
    expect(document.activeElement).toBe(warning);
    expect(document.activeElement).not.toBe(button("Confirm update"));
    expect(vi.mocked(runFirmwareUpgrade)).not.toHaveBeenCalled();

    // The repeat travels to the warning, which has no activation behaviour.
    warning.dispatchEvent(
      new KeyboardEvent("keydown", { key: "Enter", repeat: true, bubbles: true, cancelable: true }),
    );
    flushSync();
    await settle();
    expect(vi.mocked(runFirmwareUpgrade)).not.toHaveBeenCalled();

    warning.dispatchEvent(new KeyboardEvent("keyup", { key: "Enter", bubbles: true }));
    await settle();
    expect(document.activeElement).toBe(button("Confirm update"));

    // A separate, deliberate press is still the normal keyboard confirmation.
    button("Confirm update")!.click();
    await settle();
    expect(vi.mocked(runFirmwareUpgrade)).toHaveBeenCalledTimes(1);
    expect([...vi.mocked(runFirmwareUpgrade).mock.calls[0][0]]).toEqual([1, 2, 3]);
  });

  it("does not let the press that opened the warning confirm it after Tab", async () => {
    mountDialog(deviceInfoDialogText.en);
    await settle();
    await openAdvanced();
    await chooseFile(Uint8Array.from([1, 2, 3]), "B1-fw-2.03-2026.bin");

    const start = button("Start update")!;
    start.focus();
    // Enter opens the warning on keydown; the same physical press stays down.
    start.dispatchEvent(new KeyboardEvent("keydown", { key: "Enter", bubbles: true, cancelable: true }));
    start.dispatchEvent(new MouseEvent("click", { bubbles: true, detail: 0 }));
    flushSync();
    await settle();
    expect(document.activeElement).toBe(group());

    // While Enter still auto-repeats, the employee tabs to Confirm. The
    // browser replay covers the Tab path; focus is placed directly here so the
    // unit test targets the activation guard itself.
    const confirm = button("Confirm update")!;
    confirm.focus();
    expect(document.activeElement).toBe(confirm);

    // Chromium activates a button on Enter keydown. That keydown is the same
    // press, so its default must be cancelled instead of confirming.
    const repeat = new KeyboardEvent("keydown", { key: "Enter", repeat: true, bubbles: true, cancelable: true });
    confirm.dispatchEvent(repeat);
    flushSync();
    await settle();
    expect(repeat.defaultPrevented).toBe(true);
    // Even a keyboard click that bypassed the keydown cannot confirm it.
    confirm.dispatchEvent(new MouseEvent("click", { bubbles: true, detail: 0 }));
    flushSync();
    await settle();
    expect(vi.mocked(runFirmwareUpgrade)).not.toHaveBeenCalled();

    // Release, then press again: a separate press is a deliberate confirmation.
    confirm.dispatchEvent(new KeyboardEvent("keyup", { key: "Enter", bubbles: true }));
    await settle();
    confirm.dispatchEvent(new KeyboardEvent("keydown", { key: "Enter", bubbles: true, cancelable: true }));
    confirm.click();
    await settle();
    expect(vi.mocked(runFirmwareUpgrade)).toHaveBeenCalledTimes(1);
    expect([...vi.mocked(runFirmwareUpgrade).mock.calls[0][0]]).toEqual([1, 2, 3]);
  });

  it("does not let a held Space confirm on release after mouse opened the warning", async () => {
    mountDialog(deviceInfoDialogText.en);
    await settle();
    await openAdvanced();
    await chooseFile(Uint8Array.from([1, 2, 3]), "B1-fw-2.03-2026.bin");

    // Space is already down when the mouse opens the warning.
    button("Start update")!.focus();
    document.activeElement!.dispatchEvent(
      new KeyboardEvent("keydown", { key: " ", bubbles: true, cancelable: true }),
    );
    button("Start update")!.dispatchEvent(new MouseEvent("click", { bubbles: true, detail: 1 }));
    flushSync();
    await settle();
    expect(document.activeElement).toBe(group());

    // Tabbing reaches Confirm while Space is still down. Focus is placed
    // directly here; the activation guard is what this test exercises.
    const confirm = button("Confirm update")!;
    confirm.focus();
    expect(document.activeElement).toBe(confirm);

    // A button activates on Space keyup; that keyup belongs to the opening press.
    const release = new KeyboardEvent("keyup", { key: " ", bubbles: true, cancelable: true });
    confirm.dispatchEvent(release);
    flushSync();
    await settle();
    expect(release.defaultPrevented).toBe(true);
    expect(vi.mocked(runFirmwareUpgrade)).not.toHaveBeenCalled();

    // A fresh Space press is still the normal keyboard confirmation.
    confirm.dispatchEvent(new KeyboardEvent("keydown", { key: " ", bubbles: true, cancelable: true }));
    confirm.dispatchEvent(new KeyboardEvent("keyup", { key: " ", bubbles: true, cancelable: true }));
    confirm.click();
    await settle();
    expect(vi.mocked(runFirmwareUpgrade)).toHaveBeenCalledTimes(1);
  });

  it("focuses the firmware confirmation immediately after a mouse activation", async () => {
    mountDialog(deviceInfoDialogText.en);
    await settle();
    await openAdvanced();
    await chooseFile(Uint8Array.from([1, 2, 3]), "B1-fw-2.03-2026.bin");

    button("Start update")!.dispatchEvent(new MouseEvent("click", { bubbles: true, detail: 1 }));
    flushSync();
    await settle();

    expect(group()).not.toBeNull();
    expect(document.activeElement).toBe(button("Confirm update"));
    expect(vi.mocked(runFirmwareUpgrade)).not.toHaveBeenCalled();
  });

  it("shows block progress in both languages and keeps a failure with retry available", async () => {
    mountDialog(deviceInfoDialogText.en);
    await settle();
    await openAdvanced();
    await chooseFile(firmwareBytes(105), "firmware.bin");

    let finish!: (completed: boolean) => void;
    vi.mocked(runFirmwareUpgrade).mockImplementationOnce(
      () => new Promise<boolean>(resolve => { finish = resolve; }),
    );
    button("Start update")!.click();
    flushSync();
    await settle();
    button("Confirm update")!.click();
    await settle();

    firmwareUpdate.set({ state: "running", currentChunk: 2, totalChunks: 5 });
    flushSync();
    await settle();
    expect(bodyText()).toContain("Writing chunk 2 of 5 (40%)");
    const progress = document.querySelector<HTMLProgressElement>(".firmware-progress")!;
    expect(progress.value).toBe(2);
    expect(progress.max).toBe(5);

    mounted!.$set({ labels: deviceInfoDialogText.zh_cn });
    flushSync();
    await settle();
    expect(bodyText()).toContain("正在写入第 2/5 块（40%）");

    firmwareUpdate.set({ state: "failed", detail: "CRC mismatch" });
    finish(false);
    await settle();
    expect(bodyText()).toContain("固件更新失败：CRC mismatch");
    expect(bodyText()).toContain("请核对固件文件与版本后重试");
    expect(button("开始更新")!.disabled).toBe(false);

    // A retry always asks for the current device/file/version again.
    button("开始更新")!.click();
    flushSync();
    await settle();
    expect(group()?.textContent).toContain("B1-车间");
    expect(group()?.textContent).toContain("firmware.bin");
    expect(group()?.textContent).toContain("1.05");
  });

  it("reports success without keeping a second upload armed", async () => {
    mountDialog(deviceInfoDialogText.en);
    await settle();
    await openAdvanced();
    await chooseFile(firmwareBytes(105), "firmware.bin");
    vi.mocked(runFirmwareUpgrade).mockImplementationOnce(async () => {
      firmwareUpdate.set({ state: "succeeded" });
      return true;
    });

    button("Start update")!.click();
    flushSync();
    await settle();
    button("Confirm update")!.click();
    await settle();

    expect(vi.mocked(runFirmwareUpgrade)).toHaveBeenCalledTimes(1);
    expect(bodyText()).toContain("Firmware update completed and the printer was disconnected");
    // The completed selection is cleared: a late click cannot send it again.
    expect(button("Start update")!.disabled).toBe(true);
    expect(versionInput().value).toBe("");
    expect(bodyText()).toContain("No file selected");
  });

  it("distinguishes a stopped commit from one that may already have been applied", async () => {
    mountDialog(deviceInfoDialogText.en);
    await settle();
    await openAdvanced();

    firmwareUpdate.set({ state: "interrupted", commit: "not-sent" });
    flushSync();
    await settle();
    expect(bodyText()).toContain("before the final install command");
    expect(bodyText()).not.toContain("may already have applied it");

    firmwareUpdate.set({ state: "interrupted", commit: "unconfirmed" });
    flushSync();
    await settle();
    expect(bodyText()).toContain("may already have applied it");
    expect(bodyText()).toContain("firmware version");
    expect(bodyText()).not.toContain("before the final install command");
  });

  it("rejects empty or non-bin files and keeps the start action blocked while busy", async () => {
    mountDialog(deviceInfoDialogText.en);
    await settle();
    await openAdvanced();

    await chooseFile(new Uint8Array(0), "empty.bin");
    expect(bodyText()).toContain("The selected firmware file is empty");
    expect(button("Start update")!.disabled).toBe(true);
    expect(vi.mocked(runFirmwareUpgrade)).not.toHaveBeenCalled();

    // The stored cause, not a rendered sentence, follows the interface language.
    mounted!.$set({ labels: deviceInfoDialogText.zh_cn });
    flushSync();
    await settle();
    expect(bodyText()).toContain("所选固件文件为空");
    mounted!.$set({ labels: deviceInfoDialogText.en });
    flushSync();
    await settle();

    vi.spyOn(FileUtils, "pickFileAsync").mockResolvedValueOnce(
      [fakeFile(Uint8Array.from([1]), "firmware.txt")] as unknown as FileList,
    );
    button("Choose .bin file")!.click();
    flushSync();
    await settle();
    expect(bodyText()).toContain("Only .bin firmware files are supported.");
    // A rejected selection must not leave an older valid image armed.
    expect(button("Start update")!.disabled).toBe(true);
    expect(versionInput().value).toBe("");

    await chooseFile(firmwareBytes(105), "firmware.bin");
    expect(button("Start update")!.disabled).toBe(false);

    // Closing the picker is a cancel: the loaded file and version stay.
    vi.spyOn(FileUtils, "pickFileAsync").mockResolvedValueOnce([] as unknown as FileList);
    button("Choose .bin file")!.click();
    flushSync();
    await settle();
    expect(versionInput().value).toBe("1.05");
    expect(button("Start update")!.disabled).toBe(false);

    printState.set("printing");
    flushSync();
    await settle();
    expect(bodyText()).toContain("Firmware cannot be updated while printing.");
    expect(button("Start update")!.disabled).toBe(true);

    printState.set("idle");
    connectionState.set("disconnected");
    flushSync();
    await settle();
    expect(bodyText()).toContain("Connect a printer first.");
    expect(button("Start update")!.disabled).toBe(true);
  });

  it("keeps a slow earlier read from rewriting the open confirmation", async () => {
    mountDialog(deviceInfoDialogText.en);
    await settle();
    await openAdvanced();

    const first = deferredFile(Uint8Array.from([1, 11]), "first-1.11.bin");
    const second = fakeFile(Uint8Array.from([2, 22]), "second-2.22.bin");
    const picker = vi.spyOn(FileUtils, "pickFileAsync")
      .mockResolvedValueOnce([first.file] as unknown as FileList)
      .mockResolvedValueOnce([second] as unknown as FileList);

    // The first image is still being read, so it cannot be confirmed yet.
    button("Choose .bin file")!.click();
    flushSync();
    await settle();
    expect(versionInput().value).toBe("");
    expect(button("Start update")!.disabled).toBe(true);

    // The second choice completes and the employee opens its confirmation.
    button("Choose .bin file")!.click();
    flushSync();
    await settle();
    expect(versionInput().value).toBe("2.22");
    expect(button("Start update")!.disabled).toBe(false);
    button("Start update")!.click();
    flushSync();
    await settle();
    expect(group()?.textContent).toContain("second-2.22.bin");
    expect(group()?.textContent).toContain("2.22");

    // The superseded first read finishes late; it must not touch the warning.
    first.release();
    await settle();
    expect(group()?.textContent).toContain("second-2.22.bin");
    expect(group()?.textContent).not.toContain("first-1.11.bin");
    expect(versionInput().value).toBe("2.22");

    button("Confirm update")!.click();
    await settle();
    expect(vi.mocked(runFirmwareUpgrade)).toHaveBeenCalledTimes(1);
    const [sentData, sentVersion] = vi.mocked(runFirmwareUpgrade).mock.calls[0];
    expect([...sentData]).toEqual([2, 22]);
    expect(sentVersion).toBe("2.22");
    expect(picker).toHaveBeenCalledTimes(2);
  });

  it("does not arm the previous file while a replacement is still being read", async () => {
    mountDialog(deviceInfoDialogText.en);
    await settle();
    await openAdvanced();
    await chooseFile(Uint8Array.from([1, 2, 3]), "old-1.00.bin");
    expect(versionInput().value).toBe("1.00");
    expect(button("Start update")!.disabled).toBe(false);

    const next = deferredFile(Uint8Array.from([3, 33]), "new-3.33.bin");
    vi.spyOn(FileUtils, "pickFileAsync").mockResolvedValueOnce(
      [next.file] as unknown as FileList,
    );
    button("Choose .bin file")!.click();
    flushSync();
    await settle();

    // The old image was valid, but the employee is now choosing another one.
    expect(versionInput().value).toBe("");
    expect(button("Start update")!.disabled).toBe(true);
    button("Start update")!.click();
    flushSync();
    await settle();
    expect(group()).toBeNull();
    expect(vi.mocked(runFirmwareUpgrade)).not.toHaveBeenCalled();

    next.release();
    await settle();
    expect(versionInput().value).toBe("3.33");
    expect(button("Start update")!.disabled).toBe(false);
  });

  it("drops an older valid file when the replacement read fails", async () => {
    mountDialog(deviceInfoDialogText.en);
    await settle();
    await openAdvanced();
    await chooseFile(Uint8Array.from([1, 2, 3]), "old-1.00.bin");
    expect(button("Start update")!.disabled).toBe(false);

    const broken = deferredFile(Uint8Array.from([4, 44]), "broken-4.44.bin");
    vi.spyOn(FileUtils, "pickFileAsync").mockResolvedValueOnce(
      [broken.file] as unknown as FileList,
    );
    button("Choose .bin file")!.click();
    flushSync();
    await settle();
    broken.fail(new Error("disk error"));
    await settle();

    expect(bodyText()).toContain("Could not read the firmware file: disk error");
    expect(versionInput().value).toBe("");
    expect(button("Start update")!.disabled).toBe(true);
    expect(vi.mocked(runFirmwareUpgrade)).not.toHaveBeenCalled();
  });

  it("ignores a read that finishes after the dialog closes", async () => {
    mountDialog(deviceInfoDialogText.en);
    await settle();
    await openAdvanced();
    const late = deferredFile(Uint8Array.from([5, 55]), "late-5.55.bin");
    vi.spyOn(FileUtils, "pickFileAsync").mockResolvedValueOnce(
      [late.file] as unknown as FileList,
    );
    button("Choose .bin file")!.click();
    flushSync();
    await settle();

    mounted!.$set({ open: false });
    flushSync();
    await settle();
    late.release();
    await settle();
    mounted!.$set({ open: true });
    flushSync();
    await settle();
    await openAdvanced();

    expect(versionInput().value).toBe("");
    expect(button("Start update")!.disabled).toBe(true);
    expect(group()).toBeNull();
  });

  it("closes a confirmation when a different connection owns the printer", async () => {
    mountDialog(deviceInfoDialogText.en);
    await settle();
    await openAdvanced();
    await chooseFile(firmwareBytes(105), "firmware.bin");
    button("Start update")!.click();
    flushSync();
    await settle();
    expect(group()?.textContent).toContain("B1-车间");

    connectionSessionRevision.set(1);
    flushSync();
    await settle();
    expect(group()).toBeNull();
    expect(vi.mocked(runFirmwareUpgrade)).not.toHaveBeenCalled();
    expect(button("Start update")!.disabled).toBe(false);
  });
});

it("unknown print DPI permits applying a valid millimetre reading", async () => {
  printerInfo.set({} as PrinterInfo);
  printerMeta.set(undefined);
  rfidInfo.set({ paperInfo: { valid: true, paperType: LabelType.WithGaps, paperWidth: 50, paperHeight: 33 } });
  const { onApplyPaperSize } = mountDialog(deviceInfoDialogText.en);
  await settle();
  button("Use device paper size")!.click();
  flushSync();
  await settle();
  expect(group()?.textContent).toContain("400×264 px · 203 dpi");
  button("Apply size")!.click();
  await settle();
  expect(onApplyPaperSize.mock.calls[0][0]).toMatchObject({ width: 400, height: 264, dpmm: 8 });
});

it("paper proposal applies the original design grid when the printer DPI differs", async () => {
  printerInfo.set({ resolutionClass: ResolutionClass.DPI300 } as PrinterInfo);
  rfidInfo.set({ paperInfo: { valid: true, paperType: LabelType.WithGaps, paperWidth: 50, paperHeight: 33 } });
  const { onApplyPaperSize } = mountDialog(deviceInfoDialogText.en);
  await settle();
  button("Use device paper size")!.click();
  flushSync();
  await settle();
  expect(group()?.textContent).toContain("400×264 px · 203 dpi");
  expect(group()?.textContent).toContain("No gap deduction.");
  button("Apply size")!.click();
  flushSync();
  await settle();
  expect(onApplyPaperSize).toHaveBeenCalledTimes(1);
  expect(bodyText()).toContain("400×264 px · 203 dpi");
});
