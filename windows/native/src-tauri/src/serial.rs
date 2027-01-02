use serde::Serialize;
use std::{
    collections::BTreeMap,
    fs::{File, OpenOptions},
    io::{Read, Write},
    mem::size_of,
    os::windows::{fs::OpenOptionsExt, io::AsRawHandle},
    sync::{Arc, Mutex},
};
use tauri::State;
use windows_sys::Win32::{
    Devices::{
        Communication::{GetCommState, SetCommState, SetCommTimeouts, COMMTIMEOUTS, DCB},
        DeviceAndDriverInstallation::{
            SetupDiDestroyDeviceInfoList, SetupDiEnumDeviceInfo, SetupDiGetClassDevsW,
            SetupDiGetDevicePropertyW, SetupDiOpenDevRegKey, DICS_FLAG_GLOBAL, DIGCF_DEVICEINTERFACE,
            DIGCF_PRESENT, DIREG_DEV, GUID_DEVCLASS_PORTS, HDEVINFO, SP_DEVINFO_DATA,
        },
        Properties::{DEVPKEY_Device_BusReportedDeviceDesc, DEVPKEY_Device_FriendlyName, DEVPROP_TYPE_STRING},
    },
    Foundation::{DEVPROPKEY, ERROR_NO_MORE_ITEMS, INVALID_HANDLE_VALUE},
    Storage::FileSystem::QueryDosDeviceW,
    System::{
        Ioctl::GUID_DEVINTERFACE_COMPORT,
        Registry::{RegCloseKey, RegGetValueW, KEY_QUERY_VALUE, RRF_RT_REG_SZ},
    },
};

type SerialResult<T> = Result<T, String>;

#[derive(Default)]
pub struct SerialState(Arc<Mutex<Connection>>);

#[derive(Default)]
struct Connection {
    generation: u32,
    file: Option<File>,
}

impl Connection {
    fn port(&mut self, generation: u32) -> SerialResult<&mut File> {
        if self.generation != generation {
            return Err("Serial connection changed".into());
        }
        self.file.as_mut().ok_or_else(|| "Serial port is closed".into())
    }
}

fn com_number(name: &str) -> Option<u32> {
    let suffix = name.strip_prefix("COM")?;
    let number: u32 = suffix.parse().ok()?;
    (number != 0 && suffix == number.to_string()).then_some(number)
}

#[derive(Serialize)]
#[serde(rename_all = "camelCase")]
pub struct SerialPortListing {
    ports: Vec<SerialPort>,
    unmatched: Vec<DeviceReading>,
    errors: Vec<String>,
}

#[derive(Serialize)]
struct SerialPort {
    name: String,
    descriptions: Vec<String>,
    readings: Vec<DeviceReading>,
}

#[derive(Serialize)]
#[serde(rename_all = "camelCase")]
struct DeviceReading {
    source: &'static str,
    port_name: SerialResult<String>,
    bus_description: SerialResult<String>,
    friendly_name: SerialResult<String>,
}

struct DeviceInfoSet(HDEVINFO);

impl Drop for DeviceInfoSet {
    fn drop(&mut self) {
        unsafe { SetupDiDestroyDeviceInfoList(self.0) };
    }
}

fn wide_string(buffer: &[u16]) -> SerialResult<String> {
    let end = buffer.iter().position(|&code| code == 0).unwrap_or(buffer.len());
    let decoded = String::from_utf16(&buffer[..end]).map_err(|e| format!("UTF-16: {e}"))?;
    let text = decoded.trim();
    if text.is_empty() {
        return Err("Empty value".into());
    }
    Ok(text.to_owned())
}

fn device_port(set: HDEVINFO, device: &SP_DEVINFO_DATA) -> SerialResult<String> {
    let key = unsafe { SetupDiOpenDevRegKey(set, device, DICS_FLAG_GLOBAL, 0, DIREG_DEV, KEY_QUERY_VALUE) };
    if key == INVALID_HANDLE_VALUE || key.is_null() {
        return Err(format!("SetupDiOpenDevRegKey: {}", std::io::Error::last_os_error()));
    }
    let value_name: Vec<_> = "PortName".encode_utf16().chain(std::iter::once(0)).collect();
    let mut buffer = [0_u16; 32];
    let mut bytes = size_of::<[u16; 32]>() as u32;
    let status = unsafe {
        let result = RegGetValueW(key, std::ptr::null(), value_name.as_ptr(), RRF_RT_REG_SZ,
                                 std::ptr::null_mut(), buffer.as_mut_ptr().cast(), &mut bytes);
        RegCloseKey(key);
        result
    };
    if status != 0 {
        return Err(format!("RegGetValueW: {}", std::io::Error::from_raw_os_error(status as i32)));
    }
    wide_string(&buffer)
}

fn device_description(set: HDEVINFO, device: &SP_DEVINFO_DATA, property: &DEVPROPKEY) -> SerialResult<String> {
    let mut buffer = [0_u16; 256];
    let mut kind = 0;
    let ok = unsafe {
        SetupDiGetDevicePropertyW(set, device, property, &mut kind, buffer.as_mut_ptr().cast(),
                                  size_of::<[u16; 256]>() as u32, std::ptr::null_mut(), 0)
    };
    if ok == 0 {
        return Err(format!("SetupDiGetDevicePropertyW: {}", std::io::Error::last_os_error()));
    }
    if kind != DEVPROP_TYPE_STRING {
        return Err(format!("Expected a string; Windows returned type {kind}"));
    }
    wide_string(&buffer)
}

fn read_device_metadata(
    ports: &mut BTreeMap<u32, SerialPort>,
    unmatched: &mut Vec<DeviceReading>,
    errors: &mut Vec<String>,
) {
    for (source, class, flags) in [
        ("interface", &GUID_DEVINTERFACE_COMPORT, DIGCF_PRESENT | DIGCF_DEVICEINTERFACE),
        ("class", &GUID_DEVCLASS_PORTS, DIGCF_PRESENT),
    ] {
        let handle = unsafe { SetupDiGetClassDevsW(class, std::ptr::null(), std::ptr::null_mut(), flags) };
        if handle == INVALID_HANDLE_VALUE as HDEVINFO {
            errors.push(format!("{source}: SetupDiGetClassDevsW: {}", std::io::Error::last_os_error()));
            continue;
        }
        let set = DeviceInfoSet(handle);
        for index in 0.. {
            let mut device = SP_DEVINFO_DATA { cbSize: size_of::<SP_DEVINFO_DATA>() as u32, ..Default::default() };
            if unsafe { SetupDiEnumDeviceInfo(set.0, index, &mut device) } == 0 {
                let error = std::io::Error::last_os_error();
                if error.raw_os_error() != Some(ERROR_NO_MORE_ITEMS as i32) {
                    errors.push(format!("{source}: SetupDiEnumDeviceInfo: {error}"));
                }
                break;
            }
            let port_name = device_port(set.0, &device);
            if port_name.as_ref().is_ok_and(|name| name.starts_with("LPT")) {
                continue;
            }
            // Read both descriptions even when PortName failed, so diagnostics show
            // what Windows knew about a node that could not be linked to a COM port.
            let reading = DeviceReading {
                source,
                port_name,
                bus_description: device_description(set.0, &device, &DEVPKEY_Device_BusReportedDeviceDesc),
                friendly_name: device_description(set.0, &device, &DEVPKEY_Device_FriendlyName),
            };
            let number = reading.port_name.as_deref().ok().and_then(com_number);
            let Some(port) = number.and_then(|number| ports.get_mut(&number)) else {
                unmatched.push(reading);
                continue;
            };
            for description in [&reading.bus_description, &reading.friendly_name].into_iter().flatten() {
                if !port.descriptions.contains(description) {
                    port.descriptions.push(description.clone());
                }
            }
            port.readings.push(reading);
        }
    }
}

fn list_ports() -> SerialPortListing {
    let mut names = vec![0_u16; 65536];
    let count = unsafe { QueryDosDeviceW(std::ptr::null(), names.as_mut_ptr(), names.len() as u32) };
    let mut errors = Vec::new();
    if count == 0 {
        errors.push(format!("QueryDosDeviceW: {}", std::io::Error::last_os_error()));
    }
    // Retain all COM aliases, including redirected ports without any PnP metadata.
    let mut ports: BTreeMap<_, _> = names[..count as usize]
        .split(|&code| code == 0)
        .filter_map(|entry| {
            let name = String::from_utf16(entry).ok()?;
            Some((com_number(&name)?, SerialPort { name, descriptions: Vec::new(), readings: Vec::new() }))
        })
        .collect();
    let mut unmatched = Vec::new();
    read_device_metadata(&mut ports, &mut unmatched, &mut errors);
    SerialPortListing { ports: ports.into_values().collect(), unmatched, errors }
}

fn describe_open_error(name: &str, error: std::io::Error) -> String {
    match error.raw_os_error() {
        // File not found / invalid path: the COM alias disappeared.
        Some(2) | Some(3) => format!("Cannot open {name}: the port was not found ({error})"),
        // Access denied / sharing violation: another program holds the port,
        // or the device denies access.
        Some(5) | Some(32) => {
            format!("Cannot open {name}: the port is busy or access was denied ({error})")
        }
        _ => format!("Cannot open {name}: {error}"),
    }
}

fn open_port(name: &str) -> SerialResult<File> {
    if com_number(name).is_none() {
        return Err("Invalid COM port name".into());
    }
    let file = OpenOptions::new()
        .read(true)
        .write(true)
        .share_mode(0)
        .open(format!(r"\\.\{name}"))
        .map_err(|error| describe_open_error(name, error))?;
    let handle = file.as_raw_handle().cast();
    let mut settings = DCB { DCBlength: size_of::<DCB>() as u32, ..Default::default() };
    if unsafe { GetCommState(handle, &mut settings) } == 0 {
        return Err(format!("Cannot read {name} settings: {}", std::io::Error::last_os_error()));
    }
    settings.BaudRate = 115200;
    settings.ByteSize = 8;
    settings.Parity = 0;
    settings.StopBits = 0;
    // Binary mode only. DTR, RTS, RTS/CTS and XON/XOFF are disabled.
    settings._bitfield = 1;
    if unsafe { SetCommState(handle, &settings) } == 0 {
        return Err(format!("Cannot set {name} parameters: {}", std::io::Error::last_os_error()));
    }
    let timeouts = COMMTIMEOUTS {
        ReadIntervalTimeout: u32::MAX,
        ReadTotalTimeoutMultiplier: u32::MAX,
        ReadTotalTimeoutConstant: 25,
        WriteTotalTimeoutMultiplier: 0,
        WriteTotalTimeoutConstant: 2000,
    };
    if unsafe { SetCommTimeouts(handle, &timeouts) } == 0 {
        return Err(format!("Cannot set {name} timeouts: {}", std::io::Error::last_os_error()));
    }
    Ok(file)
}

async fn with_connection<T: Send + 'static>(
    state: State<'_, SerialState>,
    action: impl FnOnce(&mut Connection) -> SerialResult<T> + Send + 'static,
) -> SerialResult<T> {
    let connection = Arc::clone(&state.0);
    tauri::async_runtime::spawn_blocking(move || {
        let mut connection = connection.lock().map_err(|e| e.to_string())?;
        action(&mut connection)
    })
    .await
    .map_err(|e| e.to_string())?
}

#[tauri::command]
pub async fn serial_ports() -> SerialResult<SerialPortListing> {
    tauri::async_runtime::spawn_blocking(list_ports).await.map_err(|e| e.to_string())
}

#[tauri::command]
pub async fn serial_open(state: State<'_, SerialState>, name: String) -> SerialResult<u32> {
    with_connection(state, move |connection| {
        if connection.file.is_some() {
            return Err("A serial port is already open".into());
        }
        let generation = connection.generation.checked_add(1).ok_or("Too many serial connections")?;
        connection.file = Some(open_port(&name)?);
        connection.generation = generation;
        Ok(generation)
    }).await
}

#[tauri::command]
pub async fn serial_read(state: State<'_, SerialState>, generation: u32) -> SerialResult<Vec<u8>> {
    with_connection(state, move |connection| {
        let mut bytes = [0; 4096];
        let count = connection.port(generation)?.read(&mut bytes).map_err(|e| e.to_string())?;
        Ok(bytes[..count].to_vec())
    }).await
}

#[tauri::command]
pub async fn serial_write(state: State<'_, SerialState>, generation: u32, bytes: Vec<u8>) -> SerialResult<()> {
    if bytes.len() > 1_048_576 {
        return Err("Serial write exceeds 1 MiB".into());
    }
    with_connection(state, move |connection| {
        connection.port(generation)?.write_all(&bytes).map_err(|e| e.to_string())
    }).await
}

#[tauri::command]
pub async fn serial_close(state: State<'_, SerialState>, generation: u32) -> SerialResult<()> {
    with_connection(state, move |connection| {
        if connection.generation == generation {
            connection.file.take();
        }
        Ok(())
    }).await
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn accepts_only_canonical_com_port_aliases() {
        assert_eq!(com_number("COM3"), Some(3));
        assert_eq!(com_number("COM121"), Some(121));
        assert_eq!(com_number("COM0"), None);
        assert_eq!(com_number("COM03"), None);
        assert_eq!(com_number("LPT1"), None);
        assert_eq!(com_number("com3"), None);
        assert_eq!(com_number("\\\\.\\COM3"), None);
        assert_eq!(com_number("COM"), None);
    }

    #[test]
    fn open_errors_identify_missing_busy_and_other_failures() {
        let missing = describe_open_error("COM9", std::io::Error::from_raw_os_error(2));
        assert!(missing.contains("COM9"));
        assert!(missing.contains("not found"));
        let busy = describe_open_error("COM4", std::io::Error::from_raw_os_error(5));
        assert!(busy.contains("COM4"));
        assert!(busy.contains("busy or access was denied"));
        let sharing = describe_open_error("COM4", std::io::Error::from_raw_os_error(32));
        assert!(sharing.contains("busy or access was denied"));
        let other = describe_open_error("COM4", std::io::Error::from_raw_os_error(31));
        assert!(other.starts_with("Cannot open COM4: "));
    }
}
