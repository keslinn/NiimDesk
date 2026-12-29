// Compatibility entry for callers of the original D11 receiver.
import {
  createD11PageReceiver as createReceiver,
  type D11PageReceiverOptions as ReceiverOptions,
} from "$/printer-adapter/d11-receiver";
import { AppPrintError } from "$/utils/print_failure";

export type { D11PageReceiver } from "$/printer-adapter/d11-receiver";
export type D11PageReceiverOptions = Omit<ReceiverOptions, "timeoutError">;

export function createD11PageReceiver(
  client: Parameters<typeof createReceiver>[0],
  expectedPages: number,
  options: D11PageReceiverOptions = {},
) {
  return createReceiver(client, expectedPages, {
    ...options,
    timeoutError: expected => new AppPrintError("Timeout waiting print status", {
      reason: { code: "page-status-timeout", expected },
    }),
  });
}
