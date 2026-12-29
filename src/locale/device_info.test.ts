import { describe, expect, it } from "vitest";
import { LabelType, type PrinterInfo, type PrinterModelMeta, type RfidInfo } from "@mmote/niimbluelib";
import {
  UNAVAILABLE,
  buildDeviceInfoView,
  dimensionsText,
  modelText,
  tagText,
  textOrUnavailable,
} from "$/utils/device_info";
import { deviceInfoDialogText } from "./device_info";

const zh = deviceInfoDialogText.zh_cn;
const en = deviceInfoDialogText.en;

const tag = (tagPresent: boolean, usedPaper = 0, allPaper = 5000): RfidInfo => ({
  tagPresent,
  uuid: "u",
  barCode: "b",
  serialNumber: "s",
  usedPaper,
  allPaper,
  consumablesType: LabelType.WithGaps,
});

describe("device info localization", () => {
  it("keeps the existing English output for callers that pass no text", () => {
    expect(textOrUnavailable(0)).toBe("0");
    expect(textOrUnavailable(undefined)).toBe(UNAVAILABLE);
    expect(modelText(undefined, { modelId: 42 } as PrinterInfo)).toBe("Model 42");
    expect(tagText(tag(false), "No label tag")).toBe("No label tag");
    expect(dimensionsText(0, 0)).toBe("0 × 0 mm");
  });

  it("localizes app wording while keeping reported values, zero and missing data distinct", () => {
    const view = buildDeviceInfoView(
      { model: "B1" } as PrinterModelMeta,
      { hardwareVersion: "HW-1", softwareVersion: "FW-2" } as PrinterInfo,
      {
        labelRfidInfo: tag(true, 0, 5000),
        ribbonRfidInfo: tag(false, -1, -1),
        paperInfo: { valid: true, paperType: LabelType.WithGaps, paperWidth: 50, paperHeight: 30 },
      },
      zh.values,
    );

    // Model, hardware and firmware strings are reported by the vendor.
    expect(view.model).toBe("B1");
    expect(view.labelType).toBe("间隙标签");
    expect(view.labelUsage).toBe("0 / 5000");
    expect(view.labelPercent).toBe(0);
    expect(view.size).toBe("50 × 30 mm");
    expect(view.labelTagText).toBe("已检测到 RFID 标签");
    expect(view.ribbonTagText).toBe("未检测到碳带 RFID 标签");
    expect(view.ribbonUsage).toBeNull();

    expect(textOrUnavailable(0, zh.values)).toBe("0");
    expect(textOrUnavailable(undefined, zh.values)).toBe("不可用");
    expect(modelText(undefined, { modelId: 42 } as PrinterInfo, zh.values)).toBe("型号 42");
    expect(dimensionsText(0, 0)).toBe("0 × 0 mm");

    const missing = buildDeviceInfoView(undefined, undefined, undefined, zh.values);
    expect(missing.model).toBeNull();
    expect(missing.labelTagText).toBe("不可用");
    expect(missing.ribbonTagText).toBe("不可用");
    expect(missing.labelType).toBeNull();
    expect(missing.size).toBeNull();
  });

  it("names an absent RFID chip without implying the paper reading is missing", () => {
    // The simulated device reports a valid 40 × 30 mm paper but no RFID chips.
    const view = buildDeviceInfoView(
      undefined,
      undefined,
      {
        labelRfidInfo: tag(false),
        ribbonRfidInfo: tag(false),
        paperInfo: { valid: true, paperType: LabelType.WithGaps, paperWidth: 40, paperHeight: 30 },
      },
      zh.values,
    );

    expect(view.size).toBe("40 × 30 mm");
    expect(view.labelType).toBe("间隙标签");
    expect(view.labelTagText).toBe("未检测到纸卷 RFID 标签");
    expect(view.ribbonTagText).toBe("未检测到碳带 RFID 标签");
    // Absence refers to the RFID chip, not "no label paper" / "no ribbon".
    expect(view.labelTagText).not.toContain("未检测到标签");
    expect(view.ribbonTagText).not.toContain("未检测到标签");

    // Absent, unreported and detected remain three distinct readings.
    const unreported = buildDeviceInfoView(undefined, undefined, undefined, zh.values);
    expect(unreported.labelTagText).toBe("不可用");
    expect(unreported.ribbonTagText).toBe("不可用");
    const detected = buildDeviceInfoView(
      undefined,
      undefined,
      { labelRfidInfo: tag(true), ribbonRfidInfo: tag(true) },
      zh.values,
    );
    expect(detected.labelTagText).toBe("已检测到 RFID 标签");
    expect(detected.ribbonTagText).toBe("已检测到 RFID 标签");
    expect(new Set([
      view.labelTagText,
      view.ribbonTagText,
      unreported.labelTagText,
      detected.labelTagText,
    ]).size).toBe(4);

    // Existing English wording is unchanged.
    expect(en.values.noLabelTag).toBe("No label tag");
    expect(en.values.noRibbonTag).toBe("No ribbon tag");
  });

  it("has employee-facing copy in both languages that keeps inserted values verbatim", () => {
    expect(zh.title).toBe("设备信息");
    expect(en.title).toBe("Device info");
    expect(zh.note).not.toBe(en.note);
    expect(zh.note).toContain("0");
    expect(en.note).toContain("0");
    expect(zh.guardFailures["read-failed"]).not.toBe(en.guardFailures["read-failed"]);
    expect(zh.applySuffix(320, 96, 203, "设备")).toContain("320×96");
    expect(zh.applySuffix(320, 96, 203, "设备")).toContain("203");
    expect(zh.applySuffix(320, 96, 203, "设备")).toContain("设备");
    expect(en.applySuffix(320, 96, 203, "device")).toContain("device");
    expect(zh.paperOrigin(50, 30, "height")).toContain("50×30");
    expect(zh.paperOrigin(50, 30, "height")).toContain("画布高度");
    expect(en.paperOrigin(50, 30, "width")).toContain("canvas width");
    expect(zh.limited(384, 400, 384)).toContain("384");
    expect(zh.aligned(384)).toContain("384");
    expect(zh.labelUsageAria(0)).toContain("0%");
    expect(en.ribbonUsageAria(25)).toContain("25%");
  });


  it("covers the D07 local firmware update in both languages", () => {
    expect(zh.firmwareUpdate).toBe("固件更新");
    expect(en.firmwareUpdate).toBe("Firmware update");
    expect(zh.firmwareBrowse).not.toBe(en.firmwareBrowse);
    expect(zh.firmwareNoFile).not.toBe(en.firmwareNoFile);
    expect(zh.firmwareVersionInvalid).toContain("0–255");
    expect(en.firmwareVersionInvalid).toContain("0 and 255");
    expect(zh.firmwareFileEmpty).not.toBe(en.firmwareFileEmpty);
    expect(zh.firmwareFileType).toContain(".bin");
    expect(en.firmwareFileType).toContain(".bin");
    expect(zh.firmwareWarning("B1-车间", "fw.bin", "1.05")).toContain("B1-车间");
    expect(zh.firmwareWarning("B1-车间", "fw.bin", "1.05")).toContain("fw.bin");
    expect(zh.firmwareWarning("B1-车间", "fw.bin", "1.05")).toContain("1.05");
    expect(en.firmwareWarning("Shop B1", "fw.bin", "1.05")).toContain("Shop B1");
    expect(en.firmwareWarning("Shop B1", "fw.bin", "1.05")).toContain("fw.bin");
    expect(en.firmwareWarning("Shop B1", "fw.bin", "1.05")).toContain("1.05");
    expect(zh.firmwareProgress(2, 5, 40)).toContain("2/5");
    expect(en.firmwareProgress(2, 5, 40)).toContain("2 of 5");
    expect(zh.firmwareRetryHint).toContain("重试");
    expect(en.firmwareRetryHint).toContain("try again");
    expect(zh.firmwareRetryHintCommitUnconfirmed).toContain("核对固件版本");
    expect(en.firmwareRetryHintCommitUnconfirmed).toContain("firmware version");
    expect(zh.firmwareInterrupted).toContain("最终安装指令前");
    expect(en.firmwareInterrupted).toContain("before the final install command");
    expect(zh.firmwareInterruptedCommitUnconfirmed).toContain("无法撤回");
    expect(en.firmwareInterruptedCommitUnconfirmed).toContain("cannot be recalled");
    expect(en.firmwareInterruptedCommitUnconfirmed).toContain("firmware version");
    expect(zh.firmwareDisconnecting).not.toBe(en.firmwareDisconnecting);
    expect(zh.firmwareSucceeded).toContain("已断开");
    expect(en.firmwareSucceeded).toContain("disconnected");
    expect(zh.firmwareInterrupted).not.toBe(en.firmwareInterrupted);
    expect(zh.settingsHintFirmware).not.toBe(en.settingsHintFirmware);
    expect(zh.firmwareDismiss).not.toBe(en.firmwareDismiss);
  });

  it("covers the D06 settings and advanced tools in both languages", () => {
    expect(zh.settings).toBe("打印机设置");
    expect(en.settings).toBe("Printer settings");
    expect(zh.powerSound).not.toBe(en.powerSound);
    expect(zh.connectionSound).not.toBe(en.connectionSound);
    // Tiers 3 and 4 keep the model-dependent values visible.
    expect(zh.autoShutdownOptions[3]).toContain("45");
    expect(zh.autoShutdownOptions[3]).toContain("60");
    expect(zh.autoShutdownOptions[4]).toContain("不自动关机");
    expect(en.autoShutdownOptions[3]).toContain("depending on model");
    expect(en.autoShutdownOptions[4]).toContain("never");
    expect(zh.heartbeatStart).not.toBe(en.heartbeatStart);
    expect(zh.resetFailed).not.toBe(en.resetFailed);
    expect(zh.settingOn).toBe("开");
    expect(en.settingOn).toBe("On");
    expect(zh.settingOff).toBe("关");
    expect(en.settingOff).toBe("Off");
    expect(zh.settingsHintPartial).not.toBe(en.settingsHintPartial);
    expect(zh.settingsUnconfirmed).not.toBe(en.settingsUnconfirmed);
    expect(zh.settingsUnconfirmed).toContain("重新读取");
    expect(en.settingsUnconfirmed).toContain("read the settings again");
    expect(zh.resetUnconfirmed).not.toBe(en.resetUnconfirmed);
    expect(zh.resetUnconfirmed).toContain("重新读取");
    expect(en.resetUnconfirmed).toContain("read the settings again");
    expect(zh.settingsSaved).toContain("设备已确认");
    expect(en.settingsSaved).toContain("printer confirmed");
    expect(zh.packetIntervalHint).not.toBe(en.packetIntervalHint);
    expect(zh.packetIntervalDefault(10)).toContain("10");
    expect(en.packetIntervalDefault(10)).toContain("10");
    expect(zh.rawPrinterInfo).not.toBe(en.rawPrinterInfo);
    expect(zh.settingUnknown).not.toBe(en.settingUnknown);
  });
});
