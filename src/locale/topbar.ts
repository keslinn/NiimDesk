// Employee-facing text of the editor topbar. The labels follow the live
// interface locale; original document titles, device names and raw error
// details are never translated here.

import type { AppConnectionReason, ConnectionFailure } from "$/printer";

export type TopbarLabels = {
  newLabel: string;
  newLabelTitle: string;
  more: string;
  rename: string;
  invalidName: string;
  confirm: string;
  cancel: string;
  clearCanvas: string;
  clearCanvasTitle: string;
  library: string;
  save: string;
  closeSave: string;
  savedToLibrary: string;
  saveCopy: string;
  updateArchive: string;
  originalArchive: string;
  newTitle: string;
  staleArchive: string;
  updateFailed: string;
  saveFailed: string;
  omitData: string;
  outsidePaperNotSaved: string;
  fontsOmitted: string;
  data: string;
  dataCount: (rowCount: number) => string;
  fontsManager: string;
  fontsManagerMissing: (missingCount: number) => string;
  shortcuts: string;
  editToolbar: string;
  objectMore: string;
  rotate: string;
  mirror: string;
  rotatePaper: string;
  clockwise: string;
  counterclockwise: string;
  halfTurn: string;
  resetAngle: string;
  horizontalMirror: string;
  verticalMirror: string;
  lock: string;
  unlock: string;
  undo: string;
  undoTitle: string;
  redo: string;
  redoTitle: string;
  untitled: string;
  millimetres: string;
  dpi: string;
  printerMenu: string;
  connectedPrinter: string;
  printerSettings: string;
  connectedVia: (transport: string) => string;
  batteryLevel: (level: number) => string;

  connectionType: string;
  bluetooth: string;
  bluetoothTitle: string;
  serial: string;
  serialTitle: string;
  nativeBluetooth: string;
  nativeBluetoothTitle: string;
  connectPrinter: string;
  connectVia: (transport: string) => string;
  connecting: string;
  disconnecting: string;
  connectionDetails: string;
  connectionErrorRetry: string;
  noSupportedPort: string;
  connectFailedRetry: string;
  disconnectPrinter: string;
  noTransportTitle: string;
  nativeNoTransportTitle: string;
  noTransportInsecureTitle: string;
  connectionFailed: (rawDetail: string) => string;
  connectionHandshakeDisconnected: (code: number) => string;
  connectionHandshakeFirmware: (code: number) => string;
  connectionHandshakeUnknown: (code: number) => string;
  bluetoothPickerUnavailable: string;
  serialPickerUnavailable: string;
  connectionBluetoothActive: string;
  connectionNoTransport: string;
  connectionLostDuringSetup: string;
  connectionRecoveryFailed: string;
  connectionCleanupFailed: (detail: string) => string;
  connectionTransportCleanupFailed: (detail: string) => string;
  print: string;
};

export const topbarText = {
  zh_cn: {
    newLabel: "新建",
    newLabelTitle: "新建标签",
    more: "更多",
    rename: "重命名当前标签",
    invalidName: "请输入 1 至 200 个字符的标签名。",
    confirm: "确定",
    cancel: "取消",
    clearCanvas: "清除画布",
    clearCanvasTitle: "清除画布",
    library: "标签库",
    save: "保存",
    closeSave: "关闭保存窗口",
    savedToLibrary: "已写入标签库",
    saveCopy: "另存副本",
    updateArchive: "更新原归档",
    originalArchive: "原归档",
    newTitle: "保存后的标题",
    updateFailed: "未能更新归档",
    saveFailed: "上次保存失败",
    staleArchive: "原归档已更改或删除。请另存副本，或从标签库重新打开。",
    fontsOmitted: "归档未随附字体",
    omitData: "未勾选的数据或字体不会写入本次归档。",
    outsidePaperNotSaved: "纸外元素仅保留在当前编辑中，不随模板保存。",
    data: "数据源",
    dataCount: (rowCount: number) => `数据源 (${rowCount})`,
    fontsManager: "字体管理",
    fontsManagerMissing: (missingCount: number) => `字体管理（未确认 ${missingCount} 个）`,
    shortcuts: "键盘快捷键",
    editToolbar: "对象编辑工具栏",
    objectMore: "更多对象操作",
    rotate: "旋转",
    mirror: "镜像",
    rotatePaper: "旋转标签纸",
    clockwise: "顺时针 90°",
    counterclockwise: "逆时针 90°",
    halfTurn: "旋转 180°",
    resetAngle: "重置角度",
    horizontalMirror: "水平镜像",
    verticalMirror: "垂直镜像",
    lock: "锁定",
    unlock: "解锁",
    undo: "撤销",
    undoTitle: "撤销 (Ctrl+Z)",
    redo: "重做",
    redoTitle: "重做 (Ctrl+Shift+Z)",
    untitled: "未命名",
    millimetres: "mm",
    dpi: "dpi",
    printerMenu: "打印机菜单",
    connectedPrinter: "已连接打印机",
    printerSettings: "打印机信息与设置",
    connectedVia: transport => transport + " 已连接",
    batteryLevel: level => "电量 " + level + "%",

    connectionType: "连接类型",
    bluetooth: "蓝牙",
    bluetoothTitle: "蓝牙",
    serial: "USB",
    serialTitle: "USB 串口",
    nativeBluetooth: "原生蓝牙",
    nativeBluetoothTitle: "通过本机原生蓝牙连接",
    connectPrinter: "连接打印机",
    connectVia: transport => transport + " 连接",
    connecting: "正在连接…",
    disconnecting: "正在断开…",
    connectionDetails: "查看详情",
    connectionErrorRetry: "连接异常，重试",
    noSupportedPort: "无可用端口",
    connectFailedRetry: "连接失败，重试",
    disconnectPrinter: "断开连接",
    noTransportTitle: "此浏览器不支持蓝牙或 USB 串口直连",
    nativeNoTransportTitle: "当前应用缺少可用的原生蓝牙组件，无法连接精臣打印机",
    noTransportInsecureTitle: "连接打印机需要受信任的 HTTPS 地址。",
    // Keep the developer-facing cause next to a translated action so staff can
    // still report the original diagnostics.
    connectionFailed: (rawDetail: string) => `连接失败。请重试。详情：${rawDetail}`,
    connectionHandshakeDisconnected: (code) => `打印机已断开连接（握手码 ${code}）。`,
    connectionHandshakeFirmware: (code) => `打印机报告固件错误（握手码 ${code}）。`,
    connectionHandshakeUnknown: (code) => `打印机返回未知握手码 ${code}。`,
    bluetoothPickerUnavailable: "当前浏览器无法打开蓝牙设备选择器。",
    serialPickerUnavailable: "当前浏览器无法打开 USB 串口选择器。",
    connectionBluetoothActive: "此设备已有活动连接。请先断开该设备或选择其他设备，然后重试。",
    connectionNoTransport: "没有受支持的蓝牙或 USB 串口连接方式。",
    connectionLostDuringSetup: "连接建立过程中连接已断开。",
    connectionRecoveryFailed: "恢复连接清理失败。",
    connectionCleanupFailed: (detail) => `清理失败：${detail}`,
    connectionTransportCleanupFailed: (detail) => `传输清理失败：${detail}`,
    print: "打印",
  },
  en: {
    newLabel: "New",
    newLabelTitle: "New label",
    more: "More",
    rename: "Rename current label",
    invalidName: "Enter a label name of 1 to 200 characters.",
    confirm: "OK",
    cancel: "Cancel",
    clearCanvas: "Clear canvas",
    clearCanvasTitle: "Clear canvas",
    library: "Library",
    save: "Save",
    closeSave: "Close save dialog",
    savedToLibrary: "Saved to library",
    saveCopy: "Save a copy",
    updateArchive: "Update original",
    originalArchive: "Original archive",
    newTitle: "New title",
    updateFailed: "Archive update failed",
    saveFailed: "Previous save failed",
    staleArchive: "The original changed or was deleted. Save a copy or reopen it from the library.",
    fontsOmitted: "Fonts not embedded",
    omitData: "Unchecked data or fonts will be left out of this archive.",
    outsidePaperNotSaved: "Elements outside the paper stay only in this editing session and are not saved with templates.",
    data: "Data source",
    dataCount: (rowCount: number) => `Data source (${rowCount})`,
    fontsManager: "Font management",
    fontsManagerMissing: (missingCount: number) => `Font management (${missingCount} unconfirmed)`,
    shortcuts: "Keyboard shortcuts",
    editToolbar: "Object editing toolbar",
    objectMore: "More object actions",
    rotate: "Rotate",
    mirror: "Mirror",
    rotatePaper: "Rotate label",
    clockwise: "90° clockwise",
    counterclockwise: "90° counterclockwise",
    halfTurn: "Rotate 180°",
    resetAngle: "Reset angle",
    horizontalMirror: "Mirror horizontally",
    verticalMirror: "Mirror vertically",
    lock: "Lock",
    unlock: "Unlock",
    undo: "Undo",
    undoTitle: "Undo (Ctrl+Z)",
    redo: "Redo",
    redoTitle: "Redo (Ctrl+Shift+Z)",
    untitled: "Untitled",
    millimetres: "mm",
    dpi: "dpi",
    printerMenu: "Printer menu",
    connectedPrinter: "Connected printer",
    printerSettings: "Printer info and settings",
    connectedVia: transport => "Connected via " + transport,
    batteryLevel: level => "Battery " + level + "%",

    connectionType: "Connection type",
    bluetooth: "BLE",
    bluetoothTitle: "Bluetooth",
    serial: "USB",
    serialTitle: "USB serial port",
    nativeBluetooth: "Native BLE",
    nativeBluetoothTitle: "Native Bluetooth",
    connectPrinter: "Connect printer",
    connectVia: transport => "Connect " + transport,
    connecting: "Connecting…",
    disconnecting: "Disconnecting…",
    connectionDetails: "View details",
    connectionErrorRetry: "Connection error - retry",
    noSupportedPort: "No supported port",
    connectFailedRetry: "Connect failed - retry",
    disconnectPrinter: "Disconnect",
    noTransportTitle: "This browser supports neither Web Bluetooth nor Web Serial",
    nativeNoTransportTitle: "This app build has no usable native Bluetooth component, so it cannot connect to the NIIMBOT printer",
    noTransportInsecureTitle: "Connecting a printer requires a trusted HTTPS address.",
    connectionFailed: (rawDetail: string) => `Connection failed. Try again. Details: ${rawDetail}`,
    connectionHandshakeDisconnected: (code) => `The printer disconnected (handshake code ${code}).`,
    connectionHandshakeFirmware: (code) => `The printer reported a firmware error (handshake code ${code}).`,
    connectionHandshakeUnknown: (code) => `The printer returned an unknown handshake code ${code}.`,
    bluetoothPickerUnavailable: "The browser cannot open the Bluetooth device picker.",
    serialPickerUnavailable: "The browser cannot open the USB serial port picker.",
    connectionBluetoothActive: "This device already has an active connection. Disconnect it or choose another device, then try again.",
    connectionNoTransport: "No supported Bluetooth or USB serial connection is available.",
    connectionLostDuringSetup: "The connection was lost during setup.",
    connectionRecoveryFailed: "Recovering the connection cleanup failed.",
    connectionCleanupFailed: (detail) => `Cleanup failed: ${detail}`,
    connectionTransportCleanupFailed: (detail) => `Transport cleanup failed: ${detail}`,
    print: "Print",
  },
} satisfies Record<"zh_cn" | "en", TopbarLabels>;

export type TopbarText = (typeof topbarText)[keyof typeof topbarText];

const connectionReasonText = (labels: TopbarLabels, reason: AppConnectionReason): string => {
  switch (reason.code) {
    case "handshake-disconnect":
      return labels.connectionHandshakeDisconnected(reason.handshakeCode);
    case "handshake-firmware":
      return labels.connectionHandshakeFirmware(reason.handshakeCode);
    case "handshake-unknown":
      return labels.connectionHandshakeUnknown(reason.handshakeCode);
    case "bluetooth-picker-unavailable":
      return labels.bluetoothPickerUnavailable;
    case "serial-picker-unavailable":
      return labels.serialPickerUnavailable;
    case "bluetooth-active":
      return labels.connectionBluetoothActive;
    case "no-transport":
      return labels.connectionNoTransport;
    case "lost-during-setup":
      return labels.connectionLostDuringSetup;
    case "recovery-failed":
      return labels.connectionRecoveryFailed;
  }
};

/**
 * Render one connection failure for the current interface language. Only an
 * app-tagged `reason` is translated; `detail` and cleanup diagnostics keep
 * their original SDK/vendor text and values.
 */
export const connectionFailureText = (
  labels: TopbarLabels,
  failure: ConnectionFailure,
): string => {
  const parts: string[] = [];
  if (failure.reason !== undefined) parts.push(connectionReasonText(labels, failure.reason));
  else if (failure.detail !== undefined) parts.push(failure.detail);
  if (failure.closeError !== undefined) parts.push(labels.connectionCleanupFailed(failure.closeError));
  if (failure.resourceError !== undefined) {
    parts.push(labels.connectionTransportCleanupFailed(failure.resourceError));
  }
  return labels.connectionFailed(parts.join(" "));
};
