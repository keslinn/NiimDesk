import { modelsLibrary } from "@mmote/niimbluelib";
import "./windows-serial.css";

type Invoke = <T>(command: string, args?: Record<string, unknown>) => Promise<T>;

export function windowsSerialInvoke(): Invoke | undefined {
  if (typeof window === "undefined") return undefined;
  const host = window as Window & { __TAURI__?: { core?: { invoke?: Invoke } } };
  return host.__TAURI__?.core?.invoke;
}

type DeviceValue = { Ok: string } | { Err: string };
type DeviceReading = {
  source: "interface" | "class";
  portName: DeviceValue;
  busDescription: DeviceValue;
  friendlyName: DeviceValue;
};
type SerialPortInfo = { name: string; descriptions: string[]; readings: DeviceReading[] };
type SerialPortListing = { ports: SerialPortInfo[]; unmatched: DeviceReading[]; errors: string[] };
const knownModels = new Set<string>(modelsLibrary.map(({ model }) => model));

function matchingModel(descriptions: string[]): string | undefined {
  for (const description of descriptions) {
    const model = description.toUpperCase().split(/[^A-Z0-9_]+/).find((part) => knownModels.has(part));
    if (model) return model;
  }
  return undefined;
}

function diagnosticText(listing: SerialPortListing, chinese: boolean): string {
  const label = chinese ? {
    interface: "COM 设备接口", class: "端口设备类", port: "PortName", bus: "总线设备描述",
    friendly: "友好名称", match: "型号匹配", none: "未匹配", noNode: "没有查到对应的设备节点",
    unmatched: "未关联到可选 COM 口的设备", enumeration: "枚举错误", error: "错误", empty: "Windows 没有列出可用的 COM 串口。",
  } : {
    interface: "COM interface", class: "Ports class", port: "PortName", bus: "Bus description",
    friendly: "Friendly name", match: "Model match", none: "No match", noNode: "No associated device node found",
    unmatched: "Devices without a selectable COM port", enumeration: "Enumeration errors", error: "Error", empty: "Windows did not list any COM ports.",
  };
  function value(field: DeviceValue): string {
    return "Ok" in field ? field.Ok : `${label.error} · ${field.Err}`;
  }
  function reading(info: DeviceReading): string[] {
    return [
      `  ${label[info.source]}`,
      `    ${label.port}: ${value(info.portName)}`,
      `    ${label.bus}: ${value(info.busDescription)}`,
      `    ${label.friendly}: ${value(info.friendlyName)}`,
    ];
  }
  const sections = listing.ports.map((port) => [
    `${port.name} · ${label.match}: ${matchingModel(port.descriptions) ?? label.none}`,
    ...(port.readings.length ? port.readings.flatMap(reading) : [`  ${label.noNode}`]),
  ].join("\n"));
  if (!listing.ports.length) sections.push(label.empty);
  if (listing.unmatched.length) sections.push([label.unmatched, ...listing.unmatched.flatMap(reading)].join("\n"));
  if (listing.errors.length) sections.push([label.enumeration, ...listing.errors].join("\n"));
  return sections.join("\n\n");
}

export async function chooseWindowsPort(invoke: Invoke): Promise<string | undefined> {
  const listing = await invoke<SerialPortListing>("serial_ports");
  const { ports } = listing;
  const chinese = document.documentElement.lang.toLowerCase().startsWith("zh");
  const text = chinese ? {
    title: "连接打印机", devices: "已识别设备", other: "其他串口", available: "可用串口",
    empty: "未找到串口，请检查设备连接后重试。", cancel: "取消", close: "关闭", connect: "连接", diagnostic: "串口诊断",
  } : {
    title: "Connect printer", devices: "Recognized devices", other: "Other ports", available: "Available ports",
    empty: "No ports found. Check the connection and try again.", cancel: "Cancel", close: "Close", connect: "Connect", diagnostic: "Serial diagnostics",
  };
  const dialog = document.createElement("dialog");
  dialog.className = "windows-serial-picker";
  dialog.setAttribute("aria-label", text.title);
  const header = document.createElement("header");
  const title = document.createElement("h2");
  title.textContent = text.title;
  const close = document.createElement("button");
  close.type = "button";
  close.setAttribute("aria-label", text.close);
  close.className = "dismiss";
  close.onclick = () => dialog.close();
  header.append(title, close);

  const form = document.createElement("form");
  const body = document.createElement("div");
  body.className = "picker-body";
  const devices = document.createElement("fieldset");
  const legend = document.createElement("legend");
  devices.append(legend);
  const other = document.createElement("details");
  const summary = document.createElement("summary");
  other.append(summary);
  const unknown = document.createElement("div");
  unknown.className = "port-list";
  const connect = document.createElement("button");
  connect.type = "submit";
  connect.textContent = text.connect;
  connect.disabled = true;
  let selected: HTMLInputElement | undefined;
  for (const port of ports) {
    const model = matchingModel(port.descriptions);
    const row = document.createElement("label");
    row.className = model ? "port-row feature" : "port-row";
    const radio = document.createElement("input");
    radio.type = "radio";
    radio.name = "port";
    radio.value = port.name;
    radio.addEventListener("change", () => {
      selected = radio;
      connect.disabled = false;
    });
    const name = document.createElement("strong");
    name.textContent = model ?? port.name;
    row.append(radio, name);
    if (model) {
      const code = document.createElement("span");
      code.textContent = port.name;
      row.append(code);
      devices.append(row);
    } else {
      unknown.append(row);
    }
  }
  const recognized = devices.querySelector("input");
  if (recognized) {
    legend.textContent = text.devices;
    if (unknown.childElementCount) {
      const caption = text.other + (chinese ? "（" + unknown.childElementCount + "）" : " (" + unknown.childElementCount + ")");
      summary.textContent = caption;
      other.addEventListener("toggle", () => {
        summary.textContent = !other.open && selected && unknown.contains(selected)
          ? caption + " · " + selected.value : caption;
      });
      devices.addEventListener("change", () => {
        if (!other.open && selected && !unknown.contains(selected)) summary.textContent = caption;
      });
      other.append(unknown);
      devices.append(other);
    }
  } else if (ports.length) {
    legend.textContent = text.available;
    devices.append(unknown);
  } else {
    legend.textContent = text.empty;
  }
  body.append(devices);
  const diagnostics = document.createElement("details");
  diagnostics.className = "windows-serial-diagnostics";
  const caption = document.createElement("summary");
  caption.textContent = text.diagnostic;
  const output = document.createElement("pre");
  output.tabIndex = 0;
  output.setAttribute("aria-label", text.diagnostic);
  output.textContent = diagnosticText(listing, chinese);
  diagnostics.append(caption, output);
  const actions = document.createElement("footer");
  const cancel = document.createElement("button");
  cancel.type = "button";
  cancel.textContent = text.cancel;
  cancel.onclick = () => dialog.close();
  actions.append(cancel, connect);
  form.append(body, diagnostics, actions);
  form.addEventListener("submit", event => {
    event.preventDefault();
    if (selected?.checked) dialog.close(selected.value);
  });
  dialog.append(header, form);
  const initialFocus = devices.querySelector("input") ?? cancel;
  initialFocus.autofocus = true;
  document.body.append(dialog);
  try {
    return await new Promise<string | undefined>((resolve) => {
      dialog.addEventListener("close", () => resolve(dialog.returnValue || undefined), { once: true });
      dialog.showModal();
    });
  } finally {
    dialog.remove();
  }
}

export class WindowsSerialPort extends EventTarget {
  readable: ReadableStream<Uint8Array> | null = null;
  writable: WritableStream<Uint8Array> | null = null;
  private generation: number | undefined;

  constructor(private readonly invoke: Invoke, private readonly name: string) {
    super();
  }

  getInfo(): Record<string, never> {
    return {};
  }

  async open(): Promise<void> {
    const generation = await this.invoke<number>("serial_open", { name: this.name });
    this.generation = generation;
    this.readable = new ReadableStream<Uint8Array>({
      pull: async (controller) => {
        try {
          while (this.generation === generation) {
            const bytes = await this.invoke<number[]>("serial_read", { generation });
            if (this.generation !== generation) break;
            if (bytes.length) {
              controller.enqueue(Uint8Array.from(bytes));
              return;
            }
            await new Promise((resolve) => setTimeout(resolve, 10));
          }
          controller.close();
        } catch (error) {
          if (this.generation === generation) {
            try {
              await this.close();
            } finally {
              controller.error(error);
              this.dispatchEvent(new Event("disconnect"));
            }
          } else {
            controller.close();
          }
        }
      },
    }, { highWaterMark: 0 });
    this.writable = new WritableStream<Uint8Array>({
      write: (bytes) => this.invoke<void>("serial_write", { generation, bytes: Array.from(bytes) }),
    });
  }

  async close(): Promise<void> {
    const generation = this.generation;
    if (generation === undefined) return;
    this.generation = undefined;
    this.readable = null;
    this.writable = null;
    try {
      await this.invoke<void>("serial_close", { generation });
    } catch (error) {
      this.generation = generation;
      throw error;
    }
  }
}
