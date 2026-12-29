import { BleClient } from "@capacitor-community/bluetooth-le";
import {
  ConnectEvent,
  ConnectResult,
  DisconnectEvent,
  NiimbotAbstractClient,
  NiimbotBluetoothClient,
  NiimbotSerialClient,
  RawPacketSentEvent,
  Utils,
} from "@mmote/niimbluelib";
import type { AdapterTransportKind } from "./connection";
import { withDeviceReads } from "./client-reads";

export function instantiateClient(type: AdapterTransportKind): NiimbotAbstractClient {
  return new clients[type]();
}

// Adapted from MultiMote niimbluelib 0.49.1 capacitor_ble_impl (MIT, see THIRD_PARTY_NOTICES).
// 0.50.1 removed the native Capacitor client and its factory. The session still owns selection
// and recovery, including failure before service discovery completes.
export class NiimbotCapacitorBleClient extends NiimbotAbstractClient {
  private deviceId?: string;
  private serviceUUID?: string;
  private characteristicUUID?: string;
  private closing = false;

  async connect(options?: { deviceId: string }) {
    if (!options?.deviceId) throw new Error("No native Bluetooth device selected");
    await this.disconnect();
    await BleClient.initialize({ androidNeverForLocation: true });
    if (!(await BleClient.isEnabled())) throw new Error("Bluetooth is not enabled");
    const { deviceId } = options;
    await BleClient.connect(deviceId, () => this.onBleDisconnect());
    await BleClient.discoverServices(deviceId);
    for (const service of await BleClient.getServices(deviceId)) {
      if (service.uuid.length < 5) continue;
      const channel = service.characteristics.find(c => c.properties.notify && c.properties.writeWithoutResponse);
      if (!channel) continue;
      this.closing = false;
      this.deviceId = deviceId;
      this.serviceUUID = service.uuid;
      this.characteristicUUID = channel.uuid;
      await BleClient.startNotifications(deviceId, service.uuid, channel.uuid, value => this.processRawPacket(value));
      await this.negotiateAndGetPrinterInfo(() => this.disconnect());
      const info = { deviceName: deviceId, result: this.printerInfo.connectResult ?? ConnectResult.FirmwareErrors };
      this.emit("connect", new ConnectEvent(info));
      return info;
    }
    throw new Error("Unable to find suitable channel characteristic");
  }

  private onBleDisconnect() {
    this.closing = true;
    this.deviceId = this.serviceUUID = this.characteristicUUID = undefined;
    this.emit("disconnect", new DisconnectEvent());
  }

  getType() { return "capacitor-ble"; }
  isConnected() { return this.deviceId !== undefined; }

  override async disconnect() {
    // Block every not-yet-written packet while stopNotifications is still in
    // flight, not only after the native link is released.
    this.closing = true;
    this.stopHeartbeat();
    const id = this.deviceId;
    if (id === undefined) return;
    await BleClient.stopNotifications(id, this.serviceUUID!, this.characteristicUUID!);
    await BleClient.disconnect(id);
    if (this.isConnected()) this.onBleDisconnect();
  }

  override async sendRaw(data: Uint8Array, force?: boolean) {
    const send = async () => {
      if (this.closing) throw new Error("Channel is closed");
      await Utils.sleep(this.packetIntervalMs);
      if (this.closing || !this.deviceId) throw new Error("Channel is closed");
      const deviceId = this.deviceId;
      const serviceUUID = this.serviceUUID;
      // Read through the client proxy immediately before the native call so an
      // aborted exchange can stop during the interval and write hooks can arm.
      const characteristicUUID = this.characteristicUUID;
      if (!serviceUUID || !characteristicUUID) throw new Error("Channel is closed");
      const view = new DataView(data.buffer, data.byteOffset, data.byteLength);
      await BleClient.writeWithoutResponse(deviceId, serviceUUID, characteristicUUID, view);
      this.emit("rawpacketsent", new RawPacketSentEvent(data));
    };
    if (force) await send();
    else await this.mutex.runExclusive(send);
  }
}

const clients = {
  bluetooth: withDeviceReads(NiimbotBluetoothClient),
  serial: withDeviceReads(NiimbotSerialClient),
  "capacitor-ble": withDeviceReads(NiimbotCapacitorBleClient),
} satisfies Record<AdapterTransportKind, new () => NiimbotAbstractClient>;
