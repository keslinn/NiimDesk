// Observe the real runtime only inside Vitest. Production stores and printer.ts
// have no raw client accessor. No transport method or response is substituted.
import { vi } from "vitest";
import type { NiimbotAbstractClient } from "@mmote/niimbluelib";

let current: (() => NiimbotAbstractClient | undefined) | undefined;
vi.mock("$/printer-adapter/connection-manager", async importOriginal => {
  const actual = await importOriginal<typeof import("$/printer-adapter/connection-manager")>();
  const createConnectionRuntime: typeof actual.createConnectionRuntime = options => {
    const runtime = actual.createConnectionRuntime(options);
    current = runtime.getCurrentClient;
    return runtime;
  };
  return { ...actual, createConnectionRuntime };
});

export const getClient = () => current?.();
