// Employee-facing text of the device information window. Values reported by
// the printer (name, model, hardware/firmware strings, RFID payloads, numbers)
// are inserted verbatim; only the app-owned labels and explanations follow the
// interface language. `buildDeviceInfoView` defaults to English so existing
// callers and diagnostics keep their original wording.

import { ShutdownCode, LabelCode, type LabelTypeCode } from "$/printer-adapter/preferences";
import type { InterfaceLocale } from "$/locale/interface_language";

/** Text placed around values the device reports, or instead of a missing one. */
export type DeviceInfoValueText = {
  readonly unavailable: string;
  readonly tagDetected: string;
  readonly noLabelTag: string;
  readonly noRibbonTag: string;
  readonly modelFallback: (id: number) => string;
  readonly labelTypes: Partial<Record<LabelTypeCode, string>>;
};

/** App-owned reasons a paper-size proposal could not be prepared or applied. */
export type DeviceInfoGuardFailure =
  | "read-failed"
  | "read-incomplete"
  | "printing"
  | "not-connected"
  | "reading"
  | "busy"
  | "apply-failed";

export type DeviceInfoDialogLabels = {
  readonly locale: InterfaceLocale;
  readonly lang: "zh-CN" | "en";
  readonly title: string;
  readonly close: string;
  readonly printer: string;
  readonly label: string;
  readonly paper: string;
  readonly ribbon: string;
  readonly name: string;
  readonly model: string;
  readonly hardware: string;
  readonly firmware: string;
  readonly rfid: string;
  readonly type: string;
  readonly usage: string;
  readonly size: string;
  readonly deviceSize: string;
  readonly useDevicePaperSize: string;
  readonly applySize: string;
  readonly cancel: string;
  readonly refresh: string;
  readonly reading: string;
  readonly refreshFailed: string;
  readonly errorSeparator: string;
  readonly refreshHintPrinting: string;
  readonly refreshHintDisconnected: string;
  readonly hintReadFailed: string;
  readonly hintReadIncomplete: string;
  readonly hintPrinting: string;
  readonly hintDisconnected: string;
  readonly hintRefreshing: string;
  readonly hintPreview: string;
  readonly hintManualSize: string;
  readonly readState: Record<"unread" | "unsupported" | "read-failed", string>;
  readonly staleReadFailed: string;
  readonly staleReadIncomplete: string;
  readonly proposalGroup: string;
  readonly applyPrefix: string;
  readonly applySuffix: (
    widthPx: number,
    heightPx: number,
    dpi: number,
    source: string,
  ) => string;
  readonly paperOrigin: (
    widthMm: number,
    heightMm: number,
    crossAxis: "width" | "height",
  ) => string;
  readonly limited: (headPixels: number, limitedFrom: number, crossPixels: number) => string;
  readonly aligned: (crossPixels: number) => string;
  readonly alreadyAligned: string;
  readonly applied: (
    widthMm: string,
    heightMm: string,
    widthPx: number,
    heightPx: number,
    dpi: number,
  ) => string;
  readonly labelUsageAria: (percent: number) => string;
  readonly ribbonUsageAria: (percent: number) => string;
  readonly note: string;
  readonly settings: string;
  readonly powerSound: string;
  readonly connectionSound: string;
  readonly autoShutdown: string;
  readonly autoShutdownOptions: Readonly<Record<ShutdownCode, string>>;
  readonly settingsRead: string;
  readonly settingsReadAgain: string;
  readonly settingsReading: string;
  readonly settingUnknown: string;
  readonly settingOn: string;
  readonly settingOff: string;
  readonly settingsHintUnread: string;
  readonly settingsHintReady: string;
  readonly settingsHintPartial: string;
  readonly settingsHintReading: string;
  readonly settingsHintPrinting: string;
  readonly settingsHintDisconnected: string;
  readonly settingsHintSaving: string;
  readonly settingsReadFailed: string;
  readonly settingsApplyFailed: string;
  readonly settingsUnconfirmed: string;
  readonly settingsSaving: string;
  readonly settingsSaved: string;
  readonly settingsResetting: string;
  readonly settingsResetDone: string;
  readonly reset: string;
  readonly resetHint: string;
  readonly resetFailed: string;
  readonly resetUnconfirmed: string;
  readonly heartbeat: string;
  readonly heartbeatState: string;
  readonly heartbeatRunning: string;
  readonly heartbeatStopped: string;
  readonly heartbeatStart: string;
  readonly heartbeatStop: string;
  readonly heartbeatHint: string;
  readonly advanced: string;
  readonly advancedShow: string;
  readonly advancedHide: string;
  readonly packetInterval: string;
  readonly packetIntervalHint: string;
  readonly packetIntervalInvalid: string;
  readonly packetIntervalStorageFailed: string;
  readonly packetIntervalReset: string;
  readonly packetIntervalDefault: (defaultMs: number) => string;
  readonly rawData: string;
  readonly rawNote: string;
  readonly rawPrinterInfo: string;
  readonly rawRfidInfo: string;
  readonly rawHeartbeat: string;
  readonly rawModelMeta: string;
  readonly firmwareUpdate: string;
  readonly firmwareFile: string;
  readonly firmwareNoFile: string;
  readonly firmwareBrowse: string;
  readonly firmwareVersionLabel: string;
  readonly firmwareVersionPlaceholder: string;
  readonly firmwareVersionHeader: string;
  readonly firmwareVersionFilename: string;
  readonly firmwareVersionManual: string;
  readonly firmwareVersionMissing: string;
  readonly firmwareVersionInvalid: string;
  readonly firmwareFileType: string;
  readonly firmwareFileEmpty: string;
  readonly firmwareFileReadFailed: (detail: string) => string;
  readonly firmwareStart: string;
  readonly firmwareWarning: (device: string, file: string, version: string) => string;
  readonly firmwareConfirmGroup: string;
  readonly firmwareConfirm: string;
  readonly firmwarePreparing: string;
  readonly firmwareProgress: (current: number, total: number, percent: number) => string;
  readonly firmwareFailed: string;
  readonly firmwareRetryHint: string;
  /** A failure happened after the final install command was handed off. */
  readonly firmwareRetryHintCommitUnconfirmed: string;
  readonly firmwareDisconnecting: string;
  readonly firmwareSucceeded: string;
  readonly firmwareSucceededDisconnectFailed: string;
  readonly firmwareInterrupted: string;
  /** The final install command was handed off and may already have run. */
  readonly firmwareInterruptedCommitUnconfirmed: string;
  readonly firmwareHintDisconnected: string;
  readonly firmwareHintPrinting: string;
  readonly firmwareHintBusy: string;
  readonly settingsHintFirmware: string;
  readonly firmwareDismiss: string;
  readonly guardFailures: Record<DeviceInfoGuardFailure, string>;
  readonly values: DeviceInfoValueText;
};

const englishValues: DeviceInfoValueText = {
  unavailable: "Unavailable",
  tagDetected: "Tag detected",
  noLabelTag: "No label tag",
  noRibbonTag: "No ribbon tag",
  modelFallback: (id) => `Model ${id}`,
  labelTypes: {
    [LabelCode.WithGaps]: "Labels with gaps",
    [LabelCode.Black]: "Black mark",
    [LabelCode.Continuous]: "Continuous",
    [LabelCode.Perforated]: "Perforated",
    [LabelCode.Transparent]: "Transparent",
    [LabelCode.PvcTag]: "PVC tag",
    [LabelCode.BlackMarkGap]: "Black mark with gap",
    [LabelCode.HeatShrinkTube]: "Heat-shrink tube",
  },
};

const chineseValues: DeviceInfoValueText = {
  unavailable: "不可用",
  tagDetected: "已检测到 RFID 标签",
  // Absence is about the RFID chip, not the consumable: the dialog can still
  // show a valid paper size from the separate paper reading.
  noLabelTag: "未检测到纸卷 RFID 标签",
  noRibbonTag: "未检测到碳带 RFID 标签",
  modelFallback: (id) => `型号 ${id}`,
  labelTypes: {
    [LabelCode.WithGaps]: "间隙标签",
    [LabelCode.Black]: "黑标",
    [LabelCode.Continuous]: "连续纸",
    [LabelCode.Perforated]: "打孔标签",
    [LabelCode.Transparent]: "透明标签",
    [LabelCode.PvcTag]: "PVC 标签",
    [LabelCode.BlackMarkGap]: "黑标带间隙",
    [LabelCode.HeatShrinkTube]: "热缩管",
  },
};

export const deviceInfoDialogText = {
  zh_cn: {
    locale: "zh_cn",
    lang: "zh-CN",
    title: "设备信息",
    close: "关闭设备信息",
    printer: "打印机",
    label: "标签",
    paper: "纸张",
    ribbon: "碳带",
    name: "名称",
    model: "型号",
    hardware: "硬件",
    firmware: "固件",
    rfid: "RFID",
    type: "类型",
    usage: "用量",
    size: "尺寸",
    deviceSize: "设备尺寸",
    useDevicePaperSize: "使用设备纸张尺寸",
    applySize: "应用尺寸",
    cancel: "取消",
    refresh: "刷新",
    reading: "正在读取…",
    refreshFailed: "刷新失败",
    errorSeparator: "：",
    refreshHintPrinting: "打印期间不可用",
    refreshHintDisconnected: "连接打印机后才能刷新",
    hintReadFailed: "仅显示上次读取；刷新失败",
    hintReadIncomplete: "仅显示上次读取；上次刷新未完成",
    hintPrinting: "打印期间不可用",
    hintDisconnected: "请先连接打印机",
    hintRefreshing: "正在显示上次读取；读取完成前不能应用",
    hintPreview: "仅预览；确认前不会应用任何尺寸",
    hintManualSize: "可在「画布尺寸」中手动输入纸张宽度和高度。",
    readState: { unread: "尚未读取", unsupported: "设备不支持", "read-failed": "读取失败，请刷新" },
    staleReadFailed:
      "正在显示上一次读取。上次刷新失败，因此在成功刷新前无法预览或应用纸张尺寸。",
    staleReadIncomplete:
      "正在显示上一次读取。上次刷新未完成，因此在成功刷新前无法预览或应用纸张尺寸。",
    proposalGroup: "建议的纸张尺寸",
    applyPrefix: "应用 ",
    applySuffix: (widthPx, heightPx, dpi, source) =>
      `（${widthPx}×${heightPx} px · ${dpi} dpi，${source}）。`,
    paperOrigin: (widthMm, heightMm, crossAxis) =>
      `纸张为 ${widthMm}×${heightMm} mm；横向为${crossAxis === "height" ? "画布高度" : "画布宽度"}。`,
    limited: (headPixels, limitedFrom, crossPixels) =>
      `受 ${headPixels} px 打印头限制，由 ${limitedFrom} 截为 ${crossPixels} px。`,
    aligned: (crossPixels) => `按 8 点整行向下对齐到 ${crossPixels} px。`,
    alreadyAligned: "已按 8 点对齐。",
    applied: (widthMm, heightMm, widthPx, heightPx, dpi) =>
      `已应用 ${widthMm} × ${heightMm} mm（${widthPx}×${heightPx} px · ${dpi} dpi）。`,
    labelUsageAria: (percent) => `标签用量 ${percent}%`,
    ribbonUsageAria: (percent) => `碳带用量 ${percent}%`,
    note: "只读快照。设备或固件未报告的字段保持不可用；设备报告的 0 会显示为 0。",
    settings: "打印机设置",
    powerSound: "开关机提示音",
    connectionSound: "连接提示音",
    autoShutdown: "自动关机",
    autoShutdownOptions: {
      [ShutdownCode.ShutdownTime1]: "15 分钟",
      [ShutdownCode.ShutdownTime2]: "30 分钟",
      [ShutdownCode.ShutdownTime3]: "45 / 60 分钟（视机型）",
      [ShutdownCode.ShutdownTime4]: "60 分钟 / 不自动关机（视机型）",
    },
    settingsRead: "读取设置",
    settingsReadAgain: "重新读取",
    settingsReading: "正在读取设置…",
    settingUnknown: "尚未从设备读取",
    settingOn: "开",
    settingOff: "关",
    settingsHintUnread: "设置尚未从设备读取。请明确选择要发送的值；读取成功后可确认实际值。",
    settingsHintReady: "以下值来自设备。",
    settingsHintPartial: "部分设置尚未从设备读取。请明确选择要发送的值；重新读取可确认实际设置。",
    settingsHintReading: "正在读取；完成前不能更改。",
    settingsHintPrinting: "打印期间无法读取或更改设置。",
    settingsHintDisconnected: "连接打印机后可读取或更改设置。",
    settingsHintSaving: "正在保存；完成前不能更改其他设置。",
    settingsReadFailed: "读取设置失败",
    settingsApplyFailed: "设备已明确拒绝，设置未更改",
    settingsUnconfirmed: "设置结果未确认。设备可能已执行；请重新读取设置确认实际值",
    settingsSaving: "正在保存…",
    settingsSaved: "已保存；设备已确认更改。",
    settingsResetting: "正在复位…",
    settingsResetDone: "复位命令已确认。设置已清除，请重新读取当前值。",
    reset: "复位打印设置",
    resetHint: "发送设备的“清除设置”命令。执行后设置值可能改变，需重新读取。",
    resetFailed: "设备已明确拒绝复位，设置未更改",
    resetUnconfirmed: "复位结果未确认。设备可能已复位；请重新读取设置确认实际值",
    heartbeat: "心跳",
    heartbeatState: "状态",
    heartbeatRunning: "正在运行",
    heartbeatStopped: "已停止",
    heartbeatStart: "启动心跳",
    heartbeatStop: "停止心跳",
    heartbeatHint: "心跳在空闲时保护连接；打印期间由打印流程停止，并在打印结束后恢复。",
    advanced: "高级工具",
    advancedShow: "显示高级工具",
    advancedHide: "隐藏高级工具",
    packetInterval: "包间隔",
    packetIntervalHint: "保存在共享设置中，下次连接时使用；当前连接保持不变。留空或恢复默认会移除该值。",
    packetIntervalInvalid: "请输入不小于 0 的数字。",
    packetIntervalStorageFailed: "无法保存包间隔；共享设置保持不变。",
    packetIntervalReset: "恢复默认",
    packetIntervalDefault: (defaultMs) => `默认 ${defaultMs} ms`,
    rawData: "诊断原始数据",
    rawNote: "以下 JSON 按设备与库返回的字段原样显示，不翻译。打印机信息中的设置字段可能包含库的初值，请以上方“打印机设置”中实际读取的值为准。下方的“刷新”会更新这些快照。",
    rawPrinterInfo: "打印机信息 JSON",
    rawRfidInfo: "RFID 信息 JSON",
    rawHeartbeat: "最近一次心跳 JSON",
    rawModelMeta: "内置型号信息 JSON",
    firmwareUpdate: "固件更新",
    firmwareFile: "固件文件",
    firmwareNoFile: "尚未选择文件",
    firmwareBrowse: "选择 .bin 文件",
    firmwareVersionLabel: "版本",
    firmwareVersionPlaceholder: "x.x",
    firmwareVersionHeader: "版本取自固件文件头。可手动修改。",
    firmwareVersionFilename: "版本取自文件名。可手动修改。",
    firmwareVersionManual: "版本按填写值发送。",
    firmwareVersionMissing: "无法从文件识别版本，请手动填写。",
    firmwareVersionInvalid: "版本格式应为 x.x，且两部分都在 0–255 之间。",
    firmwareFileType: "只支持 .bin 固件文件。",
    firmwareFileEmpty: "所选固件文件为空，未加载。",
    firmwareFileReadFailed: (detail) => `无法读取固件文件：${detail}`,
    firmwareStart: "开始更新",
    firmwareWarning: (device, file, version) =>
      `即将向“${device}”写入固件 ${file}（版本 ${version}）。更新期间请勿断开连接、关闭页面或打印。确认继续？`,
    firmwareConfirmGroup: "确认固件更新",
    firmwareConfirm: "确认更新",
    firmwarePreparing: "正在准备更新…",
    firmwareProgress: (current, total, percent) => `正在写入第 ${current}/${total} 块（${percent}%）。`,
    firmwareFailed: "固件更新失败",
    firmwareRetryHint: "打印机仍保持连接。请核对固件文件与版本后重试；如果设备状态异常，请断开并重新连接。",
    firmwareRetryHintCommitUnconfirmed: "打印机可能已收到最终安装指令。请重新连接并核对固件版本后再决定是否重试。",
    firmwareDisconnecting: "固件更新完成，正在断开打印机…",
    firmwareSucceeded: "固件更新完成，打印机已断开。请重新连接打印机。",
    firmwareSucceededDisconnectFailed: "固件更新完成，但断开连接失败。请手动断开并重新连接打印机。",
    firmwareInterrupted: "固件更新在发送最终安装指令前中断。请重新连接后重新开始更新。",
    firmwareInterruptedCommitUnconfirmed: "固件更新在最终安装指令发送到连接后中断。打印机可能已执行该指令，且无法撤回。请重新连接并核对打印机固件版本，再决定是否再次更新。",
    firmwareHintDisconnected: "请先连接打印机。",
    firmwareHintPrinting: "打印期间不能更新固件。",
    firmwareHintBusy: "请等待当前设备读取或设置保存完成。",
    settingsHintFirmware: "固件更新期间不可读取或更改设置。",
    firmwareDismiss: "关闭固件更新提示",
    guardFailures: {
      "read-failed": "上一次设备读取失败。请先成功刷新，再使用设备的纸张尺寸。",
      "read-incomplete": "上一次设备读取未完成。请先成功刷新，再使用设备的纸张尺寸。",
      printing: "打印过程中不能应用纸张尺寸。",
      "not-connected": "请先连接打印机，再应用纸张尺寸。",
      reading: "请等待当前设备读取完成。",
      busy: "打印机已不再空闲或已断开连接；未更改文档。",
      "apply-failed": "无法更新文档；文档保持不变。",
    },
    values: chineseValues,
  },
  en: {
    locale: "en",
    lang: "en",
    title: "Device info",
    close: "Close device info",
    printer: "Printer",
    label: "Label",
    paper: "Paper",
    ribbon: "Ribbon",
    name: "Name",
    model: "Model",
    hardware: "Hardware",
    firmware: "Firmware",
    rfid: "RFID",
    type: "Type",
    usage: "Usage",
    size: "Size",
    deviceSize: "Device size",
    useDevicePaperSize: "Use device paper size",
    applySize: "Apply size",
    cancel: "Cancel",
    refresh: "Refresh",
    reading: "Reading…",
    refreshFailed: "Refresh failed",
    errorSeparator: ": ",
    refreshHintPrinting: "Unavailable while printing",
    refreshHintDisconnected: "Connect a printer to refresh",
    hintReadFailed: "Previous read only; refresh failed",
    hintReadIncomplete: "Previous read only; last refresh did not complete",
    hintPrinting: "Unavailable while printing",
    hintDisconnected: "Connect a printer first",
    hintRefreshing: "Showing the previous read; apply is disabled until it finishes",
    hintPreview: "Preview only; nothing is applied until you confirm",
    hintManualSize: "Enter the paper width and height manually under Canvas size.",
    readState: { unread: "Not read yet", unsupported: "Not supported by this device", "read-failed": "Read failed. Refresh to try again." },
    staleReadFailed:
      "Showing the previous read. The last refresh failed, so paper preview and apply stay disabled until a refresh succeeds.",
    staleReadIncomplete:
      "Showing the previous read. The last refresh did not complete, so paper preview and apply stay disabled until a refresh succeeds.",
    proposalGroup: "Proposed paper size",
    applyPrefix: "Apply ",
    applySuffix: (widthPx, heightPx, dpi, source) =>
      ` (${widthPx}×${heightPx} px · ${dpi} dpi, ${source}).`,
    paperOrigin: (widthMm, heightMm, crossAxis) =>
      `From ${widthMm}×${heightMm} mm paper; ${crossAxis === "height" ? "canvas height" : "canvas width"} crosses the printhead.`,
    limited: (headPixels, limitedFrom, crossPixels) =>
      `The ${headPixels} px printhead limits it from ${limitedFrom} to ${crossPixels} px.`,
    aligned: (crossPixels) => `Aligned down to ${crossPixels} px for whole 8-dot rows.`,
    alreadyAligned: "Already aligned to 8 dots.",
    applied: (widthMm, heightMm, widthPx, heightPx, dpi) =>
      `Applied ${widthMm} × ${heightMm} mm (${widthPx}×${heightPx} px · ${dpi} dpi).`,
    labelUsageAria: (percent) => `Label usage ${percent}%`,
    ribbonUsageAria: (percent) => `Ribbon usage ${percent}%`,
    note: "Read-only snapshot. Fields the device or firmware did not report stay unavailable; a reported 0 is shown as 0.",
    settings: "Printer settings",
    powerSound: "Power sound",
    connectionSound: "Connection sound",
    autoShutdown: "Auto shutdown",
    autoShutdownOptions: {
      [ShutdownCode.ShutdownTime1]: "15 min",
      [ShutdownCode.ShutdownTime2]: "30 min",
      [ShutdownCode.ShutdownTime3]: "45 / 60 min (depending on model)",
      [ShutdownCode.ShutdownTime4]: "60 min / never (depending on model)",
    },
    settingsRead: "Read settings",
    settingsReadAgain: "Read again",
    settingsReading: "Reading settings…",
    settingUnknown: "Not read from the device",
    settingOn: "On",
    settingOff: "Off",
    settingsHintUnread: "Settings have not been read from the device. Choose the value to send; a successful read confirms the actual value.",
    settingsHintReady: "These values came from the device.",
    settingsHintPartial: "Some values were not read from the device. Choose the value to send; Read again confirms the actual setting.",
    settingsHintReading: "Reading; changes are disabled until it finishes.",
    settingsHintPrinting: "Settings cannot be read or changed while printing.",
    settingsHintDisconnected: "Connect a printer to read or change settings.",
    settingsHintSaving: "Saving; other settings are disabled until it finishes.",
    settingsReadFailed: "Could not read settings",
    settingsApplyFailed: "The device refused the change; the setting was not changed",
    settingsUnconfirmed: "The setting result is unconfirmed. The printer may have applied it; read the settings again to check the actual value",
    settingsSaving: "Saving…",
    settingsSaved: "Saved; the printer confirmed the change.",
    settingsResetting: "Resetting…",
    settingsResetDone: "Reset command confirmed. Settings were cleared; read the current values again.",
    reset: "Reset printer settings",
    resetHint: "Sends the printer's clear-settings command. Values may change and need to be read again.",
    resetFailed: "The device refused the reset; the settings were not changed",
    resetUnconfirmed: "The reset result is unconfirmed. The printer may have reset its settings; read the settings again to check the actual values",
    heartbeat: "Heartbeat",
    heartbeatState: "State",
    heartbeatRunning: "Running",
    heartbeatStopped: "Stopped",
    heartbeatStart: "Start heartbeat",
    heartbeatStop: "Stop heartbeat",
    heartbeatHint: "The heartbeat protects an idle connection; printing stops it and resumes it when the print settles.",
    advanced: "Advanced tools",
    advancedShow: "Show advanced tools",
    advancedHide: "Hide advanced tools",
    packetInterval: "Packet interval",
    packetIntervalHint: "Stored in the shared settings and used on the next connection; the current connection keeps its interval. Clearing it or Reset removes the value.",
    packetIntervalInvalid: "Enter a number that is 0 or greater.",
    packetIntervalStorageFailed: "The packet interval could not be saved; shared settings are unchanged.",
    packetIntervalReset: "Reset",
    packetIntervalDefault: (defaultMs) => `Default ${defaultMs} ms`,
    rawData: "Raw diagnostics",
    rawNote: "These JSON blocks show device and library fields verbatim and are not translated. Settings fields in printer info may contain SDK defaults; the values proven in Printer settings above take precedence. Refresh below updates these snapshots.",
    rawPrinterInfo: "Printer info JSON",
    rawRfidInfo: "RFID info JSON",
    rawHeartbeat: "Last heartbeat JSON",
    rawModelMeta: "Built-in model information JSON",
    firmwareUpdate: "Firmware update",
    firmwareFile: "Firmware file",
    firmwareNoFile: "No file selected",
    firmwareBrowse: "Choose .bin file",
    firmwareVersionLabel: "Version",
    firmwareVersionPlaceholder: "x.x",
    firmwareVersionHeader: "Version read from the firmware header. You can edit it.",
    firmwareVersionFilename: "Version read from the file name. You can edit it.",
    firmwareVersionManual: "The version you entered will be sent.",
    firmwareVersionMissing: "The version could not be read from the file; enter it manually.",
    firmwareVersionInvalid: "Enter the version as x.x with both parts between 0 and 255.",
    firmwareFileType: "Only .bin firmware files are supported.",
    firmwareFileEmpty: "The selected firmware file is empty and was not loaded.",
    firmwareFileReadFailed: (detail) => `Could not read the firmware file: ${detail}`,
    firmwareStart: "Start update",
    firmwareWarning: (device, file, version) =>
      `This will write firmware ${file} (version ${version}) to "${device}". Do not disconnect, close the page, or print during the update. Continue?`,
    firmwareConfirmGroup: "Confirm firmware update",
    firmwareConfirm: "Confirm update",
    firmwarePreparing: "Preparing update…",
    firmwareProgress: (current, total, percent) => `Writing chunk ${current} of ${total} (${percent}%).`,
    firmwareFailed: "Firmware update failed",
    firmwareRetryHint: "The printer is still connected. Check the firmware file and version and try again; if the device behaves unexpectedly, disconnect and reconnect it.",
    firmwareRetryHintCommitUnconfirmed: "The printer may already have received the final install command. Reconnect and check the printer's firmware version before deciding whether to retry.",
    firmwareDisconnecting: "Firmware update completed; disconnecting the printer…",
    firmwareSucceeded: "Firmware update completed and the printer was disconnected. Reconnect the printer.",
    firmwareSucceededDisconnectFailed: "Firmware update completed, but the printer could not be disconnected. Disconnect and reconnect it manually.",
    firmwareInterrupted: "The firmware update was interrupted before the final install command was sent. Reconnect and start the update again.",
    firmwareInterruptedCommitUnconfirmed: "The firmware update was interrupted after the final install command was sent to the connection. The printer may already have applied it and it cannot be recalled. Reconnect and check the printer's firmware version before starting another update.",
    firmwareHintDisconnected: "Connect a printer first.",
    firmwareHintPrinting: "Firmware cannot be updated while printing.",
    firmwareHintBusy: "Wait for the current device read or settings save to finish.",
    settingsHintFirmware: "Settings cannot be read or changed during a firmware update.",
    firmwareDismiss: "Dismiss firmware update notice",
    guardFailures: {
      "read-failed": "The last device read failed. Refresh successfully before using its paper size.",
      "read-incomplete":
        "The last device read did not complete. Refresh successfully before using its paper size.",
      printing: "Paper size cannot be applied while printing.",
      "not-connected": "Connect a printer before applying a paper size.",
      reading: "Wait for the current device read to finish.",
      busy: "The printer is no longer idle or connected; the document was not changed.",
      "apply-failed": "The document could not be updated; it was left unchanged.",
    },
    values: englishValues,
  },
} as const satisfies Record<InterfaceLocale, DeviceInfoDialogLabels>;

/** English defaults keep helpers usable without changing their old wording. */
export const defaultDeviceInfoValueText: DeviceInfoValueText = englishValues;
