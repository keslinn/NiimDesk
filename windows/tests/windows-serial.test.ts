// @vitest-environment happy-dom
import { afterEach, describe, expect, it, vi } from "vitest";
import {
  ConnectResult, NiimbotPacket, NiimbotSerialClient, PageColorType, RequestCommandId, ResponseCommandId,
  createPrinterInfo, type EncodedImage,
} from "@mmote/niimbluelib";
import {
  chooseWindowsPort, WindowsSerialPort, windowsSerialInvoke,
} from "../native/frontend/windows-serial";

const makeListing = (ports: { name: string; descriptions: string[] }[]) => ({
  ports: ports.map(port => ({ ...port, readings: [] })),
  unmatched: [],
  errors: [],
});

function simulateWindows(options: { silent?: boolean; printTotalPages?: number } = {}) {
  const queue: number[][] = [];
  let generation = 0;
  let opened = false;
  let removed = false;
  let closeFailures = 0;
  let openError: Error | undefined;
  const writes: number[][] = [];
  function reply(command: number, data: number[]) {
    queue.push(Array.from(new NiimbotPacket(command, data).toBytes()));
  }
  const invoke = vi.fn(async (command: string, args?: Record<string, unknown>) => {
    switch (command) {
      case "serial_ports":
        return makeListing([
          { name: "COM3", descriptions: ["B3S_P LABEL PRINTER", "B3S_P COM (COM3)"] },
          { name: "COM121", descriptions: ["USB Serial Device (COM121)"] },
          { name: "COM122", descriptions: [] },
        ]);
      case "serial_open":
        expect(args?.name).toBe("COM3");
        if (openError) throw openError;
        expect(opened).toBe(false);
        opened = true;
        removed = false;
        return ++generation;
      case "serial_read":
        if (removed) throw new Error("device removed");
        return queue.shift() ?? [];
      case "serial_write": {
        expect(args?.generation).toBe(generation);
        const bytes = args?.bytes as number[];
        writes.push(bytes);
        if (options.silent) return;
        const raw = bytes[0] === 3 && bytes[1] === 0x55 ? bytes.slice(1) : bytes;
        let packet: NiimbotPacket;
        try {
          packet = NiimbotPacket.fromBytes(Uint8Array.from(raw));
        } catch {
          return;
        }
        const command = packet.command;
        if (command === RequestCommandId.Connect) {
          reply(ResponseCommandId.In_Connect, [ConnectResult.ConnectedV3]);
        } else if (command === RequestCommandId.PrinterStatusData) {
          const status = Array<number>(14).fill(0);
          status[11] = 3;
          status[12] = 16;
          reply(ResponseCommandId.In_PrinterStatusData, status);
        } else if (command === RequestCommandId.PrintStatus) {
          const page = options.printTotalPages ?? 0;
          reply(ResponseCommandId.In_PrintStatus, [(page >> 8) & 0xff, page & 0xff, 100, 100]);
        } else {
          const responses: Partial<Record<RequestCommandId, ResponseCommandId>> = {
            [RequestCommandId.SetDensity]: ResponseCommandId.In_SetDensity,
            [RequestCommandId.SetLabelType]: ResponseCommandId.In_SetLabelType,
            [RequestCommandId.PrintStart]: ResponseCommandId.In_PrintStart,
            [RequestCommandId.PageStart]: ResponseCommandId.In_PageStart,
            [RequestCommandId.SetPageSize]: ResponseCommandId.In_SetPageSize,
            [RequestCommandId.PageEnd]: ResponseCommandId.In_PageEnd,
            [RequestCommandId.PrintEnd]: ResponseCommandId.In_PrintEnd,
          };
          const response = responses[command];
          if (response !== undefined) reply(response, [1]);
        }
        return;
      }
      case "serial_close":
        expect(args?.generation).toBe(generation);
        if (closeFailures > 0) {
          closeFailures -= 1;
          throw new Error("close failed");
        }
        opened = false;
        return;
      default:
        throw new Error(command);
    }
  });
  return {
    typedInvoke: invoke as unknown as NonNullable<ReturnType<typeof windowsSerialInvoke>>,
    invoke,
    writes,
    remove: () => { removed = true; },
    failNextClose: () => { closeFailures += 1; },
    setOpenError: (error?: Error) => { openError = error; },
    isOpened: () => opened,
    currentGeneration: () => generation,
  };
}

afterEach(() => {
  vi.restoreAllMocks();
  document.body.innerHTML = "";
  document.documentElement.lang = "";
});

describe("NiimDesk native Windows serial bridge", () => {
  it("lets the actual SDK negotiate, send print commands, close and reconnect", async () => {
    const { typedInvoke, invoke, writes } = simulateWindows();
    const client = new NiimbotSerialClient();
    client.setHeartbeatAutoStart(false);
    vi.spyOn(client, "fetchPrinterInfo").mockResolvedValue(createPrinterInfo());
    vi.spyOn(client, "fetchRfidInfo").mockResolvedValue({});
    const connect = () => client.connect({
      authorizedPort: new WindowsSerialPort(typedInvoke, "COM3") as unknown as NonNullable<
        Parameters<NiimbotSerialClient["connect"]>[0]
      >["authorizedPort"],
    });
    expect((await connect()).result).toBe(ConnectResult.ConnectedV3);
    expect(writes[0]).toEqual([3, 0x55, 0x55, 0xc1, 1, 1, 0xc1, 0xaa, 0xaa]);
    expect(await client.protocol.pageStart()).toBe(true);
    expect(await client.protocol.printEnd()).toBe(true);
    expect(writes.map(frame => frame[0] === 3 ? frame[3] : frame[2])).toEqual([0xc1, 0xa5, 3, 0xf3]);
    await client.disconnect();
    expect((await connect()).result).toBe(ConnectResult.ConnectedV3);
    await client.disconnect();
    expect(invoke.mock.calls.filter(([cmd]) => cmd === "serial_close").map(([, args]) => args)).toEqual([
      { generation: 1 }, { generation: 2 },
    ]);
  });

  it("closes the native handle before notifying the SDK of a read failure", async () => {
    const { typedInvoke, invoke, remove } = simulateWindows();
    const port = new WindowsSerialPort(typedInvoke, "COM3");
    await port.open();
    const disconnected = vi.fn();
    port.addEventListener("disconnect", disconnected);
    const reader = port.readable!.getReader();
    remove();
    await expect(reader.read()).rejects.toThrow("device removed");
    expect(invoke).toHaveBeenLastCalledWith("serial_close", { generation: 1 });
    expect(disconnected).toHaveBeenCalledOnce();
    reader.releaseLock();
  });

  it("surfaces a handshake timeout and releases the port through the SDK", async () => {
    const { typedInvoke, invoke } = simulateWindows({ silent: true });
    const client = new NiimbotSerialClient();
    client.setHeartbeatAutoStart(false);
    client.protocol.setPacketTimeout(60);
    vi.spyOn(client, "fetchPrinterInfo").mockResolvedValue(createPrinterInfo());
    vi.spyOn(client, "fetchRfidInfo").mockResolvedValue({});
    const port = new WindowsSerialPort(typedInvoke, "COM3");
    await expect(client.connect({
      authorizedPort: port as unknown as NonNullable<
        Parameters<NiimbotSerialClient["connect"]>[0]
      >["authorizedPort"],
    })).rejects.toThrow();
    const closes = invoke.mock.calls.filter(([cmd]) => cmd === "serial_close");
    expect(closes.length).toBeGreaterThanOrEqual(1);
  });

  it("reports a busy/occupied port open failure without leaving streams open", async () => {
    const simulation = simulateWindows();
    simulation.setOpenError(new Error("Cannot open COM3: the port is busy or access was denied (os error 5)"));
    const port = new WindowsSerialPort(simulation.typedInvoke, "COM3");
    await expect(port.open()).rejects.toThrow("busy or access was denied");
    expect(port.readable).toBeNull();
    expect(port.writable).toBeNull();
    expect(simulation.isOpened()).toBe(false);
    simulation.setOpenError(undefined);
    await port.open();
    expect(simulation.isOpened()).toBe(true);
    await port.close();
  });

  it("retains the generation when close fails so a retry can release the native handle", async () => {
    const simulation = simulateWindows();
    const port = new WindowsSerialPort(simulation.typedInvoke, "COM3");
    await port.open();
    simulation.failNextClose();
    await expect(port.close()).rejects.toThrow("close failed");
    await port.close();
    expect(port.readable).toBeNull();
    expect(port.writable).toBeNull();
    expect(simulation.invoke.mock.calls.filter(([cmd]) => cmd === "serial_close")).toHaveLength(2);
  });

  it("propagates write failures to the SDK writer", async () => {
    const simulation = simulateWindows();
    const port = new WindowsSerialPort(simulation.typedInvoke, "COM3");
    await port.open();
    const writer = port.writable!.getWriter();
    simulation.setOpenError(undefined);
    const original = simulation.invoke.getMockImplementation()!;
    simulation.invoke.mockImplementation(async (command: string, args?: Record<string, unknown>) => {
      if (command === "serial_write") throw new Error("write denied");
      return original(command, args);
    });
    await expect(writer.write(Uint8Array.from([1, 2, 3]))).rejects.toThrow("write denied");
    writer.releaseLock();
    await port.close();
  });

  it("stops an idle read loop when the port is closed", async () => {
    const { typedInvoke, invoke } = simulateWindows({ silent: true });
    const port = new WindowsSerialPort(typedInvoke, "COM3");
    await port.open();
    const reader = port.readable!.getReader();
    const pending = reader.read();
    await port.close();
    const outcome = await Promise.race([
      pending.then(() => "read-resolved", () => "read-rejected"),
      new Promise(resolve => setTimeout(() => resolve("read-timeout"), 500)),
    ]);
    expect(["read-resolved", "read-rejected"]).toContain(outcome);
    expect(invoke).toHaveBeenLastCalledWith("serial_close", { generation: 1 });
    reader.releaseLock();
  });

  it("returns the chosen COM number and does not select another port on cancel", async () => {
    const { typedInvoke, invoke } = simulateWindows();
    const selectPort = chooseWindowsPort(typedInvoke);
    await vi.waitFor(() => expect(document.querySelector(".windows-serial-picker[open]")).not.toBeNull());
    const dialog = document.querySelector<HTMLDialogElement>(".windows-serial-picker")!;
    const radios = Array.from(dialog.querySelectorAll<HTMLInputElement>("input"));
    expect(radios.map(radio => radio.value)).toEqual(["COM3", "COM121", "COM122"]);
    expect(dialog.querySelector(".feature strong")!.textContent).toBe("B3S_P");
    expect(dialog.querySelectorAll("details[open]")).toHaveLength(0);
    const submit = dialog.querySelector<HTMLButtonElement>("[type=submit]")!;
    expect(submit.disabled).toBe(true);
    radios[0].click();
    expect(submit.disabled).toBe(false);
    dialog.querySelector("form")!.dispatchEvent(new Event("submit"));
    expect(await selectPort).toBe("COM3");
    const cancel = chooseWindowsPort(typedInvoke);
    await vi.waitFor(() => expect(document.querySelector(".windows-serial-picker[open]")).not.toBeNull());
    document.querySelector<HTMLButtonElement>(".windows-serial-picker footer button[type=button]")!.click();
    expect(await cancel).toBeUndefined();
    expect(invoke.mock.calls).toEqual([["serial_ports"], ["serial_ports"]]);
  });

  it("uses the current COM number on every open and leaves unrecognized names as COM only", async () => {
    const ports = vi.fn()
      .mockResolvedValueOnce(makeListing([{ name: "COM3", descriptions: ["B3S_P LABEL PRINTER"] }]))
      .mockResolvedValueOnce(makeListing([
        { name: "COM3", descriptions: ["B3S_PX USB serial (COM3)"] },
        { name: "COM12", descriptions: ["Virtual Serial Device", "b3s_p COM (COM12)"] },
      ]));
    const invoke = ports as unknown as NonNullable<ReturnType<typeof windowsSerialInvoke>>;
    const firstResult = chooseWindowsPort(invoke);
    await vi.waitFor(() => expect(document.querySelector(".windows-serial-picker[open]")).not.toBeNull());
    const firstPicker = document.querySelector<HTMLInputElement>(".windows-serial-picker input")!;
    expect(firstPicker.value).toBe("COM3");
    expect(firstPicker.closest("label")!.textContent).toContain("B3S_P");
    firstPicker.click();
    firstPicker.form!.dispatchEvent(new Event("submit"));
    expect(await firstResult).toBe("COM3");
    const updatedResult = chooseWindowsPort(invoke);
    await vi.waitFor(() => expect(document.querySelector(".windows-serial-picker[open]")).not.toBeNull());
    const updatedPicker = document.querySelector<HTMLInputElement>(".windows-serial-picker .feature input")!;
    expect(updatedPicker.value).toBe("COM12");
    expect(updatedPicker.closest("label")!.textContent).toContain("B3S_P");
    expect(document.querySelector(".windows-serial-picker .port-list label")!.textContent).toBe("COM3");
    updatedPicker.click();
    updatedPicker.form!.dispatchEvent(new Event("submit"));
    expect(await updatedResult).toBe("COM12");
    expect(ports.mock.calls).toEqual([["serial_ports"], ["serial_ports"]]);
  });

  it("shows actual metadata values and failures from both lookups before any open", async () => {
    const mock = vi.fn().mockResolvedValue({
      ports: [
        {
          name: "COM5", descriptions: ["B203 COM"], readings: [{
            source: "interface", portName: { Ok: "COM5" }, busDescription: { Ok: "B203 COM" },
            friendlyName: { Ok: "Niimbot Serial Port (COM5)" },
          }],
        },
        {
          name: "COM6", descriptions: [], readings: [{
            source: "class", portName: { Ok: "COM6" },
            busDescription: { Err: "SetupDiGetDevicePropertyW: denied (os error 5)" },
            friendlyName: { Err: "Empty value" },
          }],
        },
        { name: "COM7", descriptions: [], readings: [] },
      ],
      unmatched: [{
        source: "class", portName: { Err: "RegGetValueW: missing (os error 2)" },
        busDescription: { Ok: "M2_H" }, friendlyName: { Ok: "Niimbot Serial Port (COM7)" },
      }],
      errors: ["interface: SetupDiEnumDeviceInfo: os error 5"],
    });
    document.documentElement.lang = "zh-CN";
    const pending = chooseWindowsPort(mock as unknown as NonNullable<ReturnType<typeof windowsSerialInvoke>>);
    await vi.waitFor(() => expect(document.querySelector(".windows-serial-picker[open]")).not.toBeNull());
    expect(document.querySelector(".windows-serial-picker h2")!.textContent).toBe("连接打印机");
    expect(document.querySelector(".windows-serial-picker .dismiss")!.getAttribute("aria-label")).toBe("关闭");
    expect(Array.from(document.querySelectorAll(".windows-serial-picker footer button")).map(button => button.textContent))
      .toEqual(["取消", "连接"]);
    const details = document.querySelector<HTMLDetailsElement>(".windows-serial-diagnostics")!;
    expect(details.querySelector("summary")!.textContent).toBe("串口诊断");
    expect(details.open).toBe(false);
    details.open = true;
    const output = document.querySelector(".windows-serial-diagnostics pre")!.textContent;
    expect(output).toContain("COM5 · 型号匹配: B203");
    expect(output).toContain("总线设备描述: B203 COM");
    expect(output).toContain("友好名称: Niimbot Serial Port (COM5)");
    expect(output).toContain("COM6 · 型号匹配: 未匹配");
    expect(output).toContain("总线设备描述: 错误 · SetupDiGetDevicePropertyW: denied (os error 5)");
    expect(output).toContain("COM7 · 型号匹配: 未匹配\n  没有查到对应的设备节点");
    expect(output).toContain("未关联到可选 COM 口的设备");
    expect(output).toContain("PortName: 错误 · RegGetValueW: missing (os error 2)");
    expect(output).toContain("interface: SetupDiEnumDeviceInfo: os error 5");
    expect(mock.mock.calls).toEqual([["serial_ports"]]);
    document.querySelector<HTMLButtonElement>(".windows-serial-picker footer button[type=button]")!.click();
    expect(await pending).toBeUndefined();
  });

  it("localizes the retained picker in English and keeps empty-port errors visible", async () => {
    document.documentElement.lang = "en";
    const mock = vi.fn().mockResolvedValue({ ports: [], unmatched: [], errors: ["QueryDosDeviceW: os error 5"] });
    const pending = chooseWindowsPort(mock as unknown as NonNullable<ReturnType<typeof windowsSerialInvoke>>);
    await vi.waitFor(() => expect(document.querySelector(".windows-serial-picker[open]")).not.toBeNull());
    expect(document.querySelector(".windows-serial-picker h2")!.textContent).toBe("Connect printer");
    expect(document.querySelector(".windows-serial-picker .dismiss")!.getAttribute("aria-label")).toBe("Close");
    expect(Array.from(document.querySelectorAll(".windows-serial-picker footer button")).map(button => button.textContent))
      .toEqual(["Cancel", "Connect"]);
    expect(document.querySelector(".windows-serial-diagnostics summary")!.textContent).toBe("Serial diagnostics");
    expect(document.querySelector<HTMLButtonElement>(".windows-serial-picker button[type=submit]")!.disabled).toBe(true);
    expect(document.querySelector(".windows-serial-diagnostics pre")!.textContent).toContain("QueryDosDeviceW: os error 5");
    expect(document.querySelector(".windows-serial-picker legend")!.textContent).toBe(
      "No ports found. Check the connection and try again.",
    );
    document.querySelector<HTMLButtonElement>(".windows-serial-picker button[type=button]")!.click();
    expect(await pending).toBeUndefined();
    expect(mock.mock.calls).toEqual([["serial_ports"]]);
  });

  it("propagates enumeration failures without opening a port", async () => {
    const mock = vi.fn().mockRejectedValue(new Error("IPC unavailable"));
    await expect(chooseWindowsPort(
      mock as unknown as NonNullable<ReturnType<typeof windowsSerialInvoke>>,
    )).rejects.toThrow("IPC unavailable");
    expect(mock).toHaveBeenCalledOnce();
    expect(document.querySelector(".windows-serial-picker")).toBeNull();
  });

  it("prints one simulated label with matching output and copy counts and blocks over-submission", async () => {
    const pageCommands = (writes: number[][]) => writes.map(frame => {
      const raw = frame[0] === 3 && frame[1] === 0x55 ? frame.slice(1) : frame;
      const packet = NiimbotPacket.fromBytes(Uint8Array.from(raw));
      return { command: packet.command, data: Array.from(packet.data) };
    });
    const image = {
      pageColor: PageColorType.SingleColor,
      rows: 2,
      cols: 8,
      rowsData: [{
        dataType: "pixels", rowNumber: 1, repeat: 1,
        rowDataBlack: Uint8Array.from([0x80]), blackPixelsCount: 1,
        redPixelsCount: 0, grayPixelsCount: 0,
      }],
    } as unknown as EncodedImage;
    const runPrint = async (quantity: number) => {
      const simulation = simulateWindows({ printTotalPages: quantity });
      const client = new NiimbotSerialClient();
      client.setHeartbeatAutoStart(false);
      vi.spyOn(client, "fetchPrinterInfo").mockResolvedValue(createPrinterInfo());
      vi.spyOn(client, "fetchRfidInfo").mockResolvedValue({});
      await client.connect({
        authorizedPort: new WindowsSerialPort(simulation.typedInvoke, "COM3") as unknown as NonNullable<
          Parameters<NiimbotSerialClient["connect"]>[0]
        >["authorizedPort"],
      });
      client.getPrinterInfo().printheadWidth = 384;
      const task = client.protocol.newPrintTask("B1", {
        totalPages: quantity,
        pageColor: PageColorType.SingleColor,
        statusPollIntervalMs: 5,
        statusTimeoutMs: 400,
        pageTimeoutMs: 400,
        speed: 1,
      });
      await task.printInit();
      await task.printPage(image, quantity);
      expect(() => task.printPage(image, 1)).toThrow(/too many pages/);
      await task.waitForFinished();
      expect(await task.printEnd()).toBe(true);
      await client.disconnect();
      return pageCommands(simulation.writes);
    };
    const single = await runPrint(1);
    const double = await runPrint(2);
    const rowData = (commands: { command: number; data: number[] }[]) =>
      commands.filter(entry =>
        entry.command === RequestCommandId.PrintBitmapRow ||
        entry.command === RequestCommandId.PrintBitmapRowIndexed ||
        entry.command === RequestCommandId.PrintEmptyRow).map(entry => entry.data);
    expect(rowData(single)).toEqual(rowData(double));
    const pageSize = (commands: { command: number; data: number[] }[]) =>
      commands.filter(entry => entry.command === RequestCommandId.SetPageSize);
    expect(pageSize(single)).toHaveLength(1);
    expect(pageSize(double)).toHaveLength(1);
    // B1 setPageSize6b: rows(2) cols(2) copies(2) big-endian; rows and cols stay identical.
    expect(pageSize(single)[0].data.slice(0, 4)).toEqual(pageSize(double)[0].data.slice(0, 4));
    expect(pageSize(single)[0].data.slice(4, 6)).toEqual([0, 1]);
    expect(pageSize(double)[0].data.slice(4, 6)).toEqual([0, 2]);
    for (const commands of [single, double]) {
      expect(commands.filter(entry => entry.command === RequestCommandId.PageStart)).toHaveLength(1);
      expect(commands.filter(entry => entry.command === RequestCommandId.PageEnd)).toHaveLength(1);
      expect(commands.filter(entry => entry.command === RequestCommandId.PrintStart)).toHaveLength(1);
      expect(commands.filter(entry => entry.command === RequestCommandId.PrintEnd)).toHaveLength(1);
    }
  });
});
