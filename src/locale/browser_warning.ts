export const browserWarningText = {
  zh_cn: {
    noTransport:
      "此浏览器不支持蓝牙或 USB 串口直连，无法连接精臣打印机。仍可编辑和保存标签；需要打印时请换用支持 Web Bluetooth 或 Web Serial 的浏览器。",
    dismissNoTransport: "关闭不支持直连的提示",
    insecureContext: "当前地址不支持蓝牙或 USB 串口连接，请使用受信任的 HTTPS 地址访问。你仍可编辑和保存标签。",
    keepLabel: "如何保留当前标签？",
    transferSteps: [
      "换地址后，原地址的标签库不会自动转移。要带上批量数据，请先在当前地址打开「数据源」，勾选「启用批量打印」。从 Excel 导入的数据也适用。",
      "打开「标签库」，选择「导出当前标签 → 导出 JSON」。如果出现附件选项，按需勾选批量数据和自定义字体，再点击「导出 JSON」。",
      "确认文件已保存。到新地址的「标签库」选择「导入 JSON」。",
    ],
    paperScope: "完全在纸面外的临时元素不会随标签导出。",
    dismissInsecureContext: "关闭需要受信任 HTTPS 地址的连接提示",
    nativeNoTransport:
      "当前应用缺少可用的原生蓝牙组件，无法连接精臣打印机。仍可编辑和保存标签；需要打印时请安装包含蓝牙组件的应用版本。",
    dismissNativeNoTransport: "关闭缺少原生蓝牙组件的提示",
    canvasModified:
      "浏览器会改变读取到的画布像素（常见于反指纹保护），预览、缩略图或打印结果可能与画布略有差异。仍可继续编辑和保存。",
    dismissCanvasModified: "关闭画布读取异常提示",
    canvasBlocked:
      "浏览器无法完整读取测试画布，依赖画布读取的预览、缩略图或打印可能不可用。仍可继续编辑和保存。",
    dismissCanvasBlocked: "关闭画布读取受阻提示",
    dismiss: "关闭",
  },
  en: {
    noTransport:
      "This browser supports neither Web Bluetooth nor Web Serial, so it cannot connect to a NIIMBOT printer over Bluetooth or USB serial. You can still edit and save labels; use a browser that supports one of these direct connections to print.",
    dismissNoTransport: "Dismiss unsupported connection warning",
    insecureContext: "Bluetooth and USB serial connections are unavailable at this address. Open NiimDesk at a trusted HTTPS address to connect. You can still edit and save labels.",
    keepLabel: "How do I keep my current label?",
    transferSteps: [
      "Your library does not move automatically to a new address. To take batch data with you, open Data source at the current address and select “Enable batch printing”. This also applies to data imported from Excel.",
      "In Library, choose Export current label → Export JSON. If attachment options appear, select any batch data and custom fonts you need, then click Export JSON.",
      "Check that the file was saved. At the new address, open Library and choose Import JSON.",
    ],
    paperScope: "Temporary objects entirely outside the paper are excluded from the export.",
    dismissInsecureContext: "Dismiss trusted HTTPS connection notice",
    nativeNoTransport:
      "This app build has no usable native Bluetooth component, so it cannot connect to the NIIMBOT printer. You can still edit and save labels; install a build that includes the Bluetooth component to print.",
    dismissNativeNoTransport: "Dismiss missing native Bluetooth component notice",
    canvasModified:
      "This browser changes the pixels returned by canvas reads (often an anti-fingerprinting protection), so previews, thumbnails, or printed output may differ slightly from the canvas. You can still edit and save labels.",
    dismissCanvasModified: "Dismiss canvas read warning",
    canvasBlocked:
      "This browser could not read the full test canvas, so previews, thumbnails, or printing that read the canvas may be unavailable. You can still edit and save labels.",
    dismissCanvasBlocked: "Dismiss canvas read blocked warning",
    dismiss: "Dismiss",
  },
} as const;

export type BrowserWarningLabels = (typeof browserWarningText)[keyof typeof browserWarningText];
