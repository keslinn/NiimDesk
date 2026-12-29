import {
  type CombinedRfidInfo, type NiimbotAbstractClient, RfidInfoFetchedEvent,
} from "@mmote/niimbluelib";
import type { ConsumableReadIssues } from "./consumables";
import { UnsupportedDeviceReply } from "./request-exchange";

// The SDK calls these same methods during negotiation, refresh, a change of
// stock and print completion. Keep every transport on one implementation.
export function withDeviceReads<T extends new (...args: any[]) => NiimbotAbstractClient>(Base: T): T {
  abstract class ObservedClient extends Base {
    private readRevision = 0;

    override async fetchPrinterInfo() {
      // 0.50.1 mutates the previous snapshot in place, including when it catches
      // a failed width query. Preserve negotiated fields, not stale readings.
      const previous = this.printerInfo;
      const fresh = { ...previous, settings: { ...previous.settings } };
      delete fresh.printheadWidth;
      delete fresh.resolutionClass;
      delete fresh.capabilities;
      this.printerInfo = fresh;
      try {
        return await super.fetchPrinterInfo();
      } catch (error) {
        if (this.printerInfo === fresh) this.printerInfo = previous;
        throw error;
      }
    }

    override async fetchRfidInfo(): Promise<CombinedRfidInfo> {
      // The SDK discards the reason when it catches each optional read. Use
      // its protocol, parsers and original order once, before that information
      // disappears. Never infer support from a model name or a previous read.
      const revision = ++this.readRevision;
      const previous = this.rfidInfo;
      const current = () => revision === this.readRevision && previous === this.rfidInfo;
      const info: CombinedRfidInfo = {};
      const issues: ConsumableReadIssues = {};
      const read = async (key: keyof ConsumableReadIssues, run: () => Promise<void>) => {
        if (!current()) return;
        try {
          await run();
        } catch (error) {
          issues[key] = error instanceof UnsupportedDeviceReply ? "unsupported" : "read-failed";
          if (issues[key] === "read-failed") console.warn("Unable to read", key, error);
        }
      };
      await read("labelTag", async () => { info.labelRfidInfo = await this.protocol.rfidInfo(); });
      await read("paper", async () => { info.paperInfo = await this.protocol.getPaperInfo(); });
      await read("ribbonTag", async () => { info.ribbonRfidInfo = await this.protocol.rfidInfo2(); });
      if (!current()) return this.rfidInfo;
      // Keep the existing raw JSON panel faithful to the SDK payload.
      if (Object.keys(issues).length) Object.defineProperty(info, "readIssues", { value: issues });
      this.rfidInfo = info;
      this.emit("rfidinfofetched", new RfidInfoFetchedEvent(info));
      return info;
    }
  }
  return ObservedClient;
}
