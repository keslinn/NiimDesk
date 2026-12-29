import { describe, expect, it } from "vitest";
import { NiimbotBluetoothClient, NiimbotSerialClient } from "@mmote/niimbluelib";
import * as legacyClient from "$/printer-adapter/client-factory";
import * as adapterClients from "./clients";

describe("printer client factory seam", () => {
  it("keeps the legacy printer_client exports as thin forwards to the adapter tree", () => {
    expect(legacyClient.instantiateClient).toBe(adapterClients.instantiateClient);
    expect(legacyClient.NiimbotCapacitorBleClient).toBe(adapterClients.NiimbotCapacitorBleClient);
  });

  it.each([
    ["serial", "serial", NiimbotSerialClient],
    ["bluetooth", "bluetooth", NiimbotBluetoothClient],
    ["capacitor-ble", "capacitor-ble", adapterClients.NiimbotCapacitorBleClient],
  ] as const)(
    "creates the real %s SDK client through the production factory",
    (type, expectedType, expectedClass) => {
      const client = legacyClient.instantiateClient(type);
      expect(client).toBeInstanceOf(expectedClass);
      expect(client.getType()).toBe(expectedType);
    },
  );
});
