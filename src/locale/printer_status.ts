import type { ConnState } from "$/printer";
import { readInterfaceLocale } from "$/locale/interface_language";

export const printerStatusText = {
  zh_cn: {
    disconnected: "打印机未连接",
    connecting: "正在连接打印机…",
    connected: "打印机已连接",
    disconnecting: "正在断开打印机…",
    error: "打印机连接异常",
    failed: "打印机连接失败",
    document: "文档",
  },
  en: {
    disconnected: "NO PRINTER",
    connecting: "CONNECTING…",
    connected: "PRINTER CONNECTED",
    disconnecting: "DISCONNECTING…",
    error: "PRINTER CONNECTION ERROR",
    failed: "PRINTER CONNECTION FAILED",
    document: "DOCUMENT",
  },
} satisfies Record<"zh_cn" | "en", Record<ConnState | "failed" | "document", string>>;

// Use NiimBlue's saved locale without rewriting another client's preference.
export function readStatusLocale(): keyof typeof printerStatusText {
  return readInterfaceLocale();
}
