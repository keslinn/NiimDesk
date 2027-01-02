# External desktop verification helpers for the Windows runner only.
# Pure ASCII source (PowerShell 5.1 safe); localized UI names use \u escapes.
param(
  [Parameter(Mandatory = $true)]
  [ValidateSet("list-windows", "window-info", "wait-cancel-chooser", "close-window", "serial-ports", "environment", "token-info", "launch-nonadmin")]
  [string]$Action,
  [int]$ProcessId = 0,
  [string]$Baseline = "",
  [int]$TimeoutSeconds = 20,
  [string]$ExpectedTitle = "",
  [string]$ExePath = "",
  [string]$WorkingDirectory = "",
  [string]$EnvironmentJson = "{}"
)

$ErrorActionPreference = "Stop"
$ProgressPreference = "SilentlyContinue"
[Console]::OutputEncoding = New-Object -TypeName System.Text.UTF8Encoding -ArgumentList $false

Add-Type -AssemblyName UIAutomationClient
Add-Type -AssemblyName UIAutomationTypes
Add-Type -AssemblyName System.Windows.Forms
Add-Type -AssemblyName System

if (-not ("NiimDeskWin32" -as [type])) {
  Add-Type -TypeDefinition @"
using System;
using System.Collections;
using System.Collections.Generic;
using System.ComponentModel;
using System.Runtime.InteropServices;
using System.Security.Principal;
using System.Text;

public static class NiimDeskWin32 {
  public delegate bool EnumWindowsProc(IntPtr hWnd, IntPtr lParam);

  [StructLayout(LayoutKind.Sequential)]
  public struct RECT { public int Left, Top, Right, Bottom; }

  [DllImport("user32.dll")]
  public static extern bool EnumWindows(EnumWindowsProc callback, IntPtr lParam);
  [DllImport("user32.dll")]
  public static extern bool IsWindowVisible(IntPtr hWnd);
  [DllImport("user32.dll", CharSet = CharSet.Unicode)]
  public static extern int GetWindowText(IntPtr hWnd, StringBuilder text, int count);
  [DllImport("user32.dll", CharSet = CharSet.Unicode)]
  public static extern int GetWindowTextLength(IntPtr hWnd);
  [DllImport("user32.dll", CharSet = CharSet.Unicode)]
  public static extern int GetClassName(IntPtr hWnd, StringBuilder text, int count);
  [DllImport("user32.dll")]
  public static extern uint GetWindowThreadProcessId(IntPtr hWnd, out uint processId);
  [DllImport("user32.dll")]
  public static extern bool GetWindowRect(IntPtr hWnd, out RECT rect);
  [DllImport("user32.dll")]
  public static extern bool SetForegroundWindow(IntPtr hWnd);
  [DllImport("user32.dll")]
  public static extern bool PostMessage(IntPtr hWnd, uint msg, IntPtr wParam, IntPtr lParam);

  public class WindowRecord {
    public long hwnd;
    public string title;
    public string className;
    public int processId;
    public int left, top, right, bottom;
  }

  public static List<WindowRecord> ListVisibleWindows() {
    var result = new List<WindowRecord>();
    EnumWindows(delegate(IntPtr hWnd, IntPtr lParam) {
      if (!IsWindowVisible(hWnd)) return true;
      int length = GetWindowTextLength(hWnd);
      if (length <= 0) return true;
      var title = new StringBuilder(length + 1);
      GetWindowText(hWnd, title, title.Capacity);
      var cls = new StringBuilder(256);
      GetClassName(hWnd, cls, cls.Capacity);
      uint pid;
      GetWindowThreadProcessId(hWnd, out pid);
      RECT rect;
      GetWindowRect(hWnd, out rect);
      result.Add(new WindowRecord {
        hwnd = hWnd.ToInt64(),
        title = title.ToString(),
        className = cls.ToString(),
        processId = (int)pid,
        left = rect.Left,
        top = rect.Top,
        right = rect.Right,
        bottom = rect.Bottom
      });
      return true;
    }, IntPtr.Zero);
    return result;
  }

  public static bool CloseMainWindowOfProcess(int processId) {
    foreach (var window in ListVisibleWindows()) {
      if (window.processId == processId) {
        return PostMessage(new IntPtr(window.hwnd), 0x0010, IntPtr.Zero, IntPtr.Zero);
      }
    }
    return false;
  }

  public static bool SendEscape(long hwnd) {
    var handle = new IntPtr(hwnd);
    SetForegroundWindow(handle);
    PostMessage(handle, 0x0100, new IntPtr(0x1B), IntPtr.Zero);
    PostMessage(handle, 0x0101, new IntPtr(0x1B), IntPtr.Zero);
    return true;
  }

  public static bool CloseWindow(long hwnd) {
    return PostMessage(new IntPtr(hwnd), 0x0010, IntPtr.Zero, IntPtr.Zero);
  }

  [StructLayout(LayoutKind.Sequential, CharSet = CharSet.Unicode)]
  public struct PROCESSENTRY32 {
    public uint dwSize;
    public uint cntUsage;
    public uint th32ProcessID;
    public IntPtr th32DefaultHeapID;
    public uint th32ModuleID;
    public uint cntThreads;
    public uint th32ParentProcessID;
    public int pcPriClassBase;
    public uint dwFlags;
    [MarshalAs(UnmanagedType.ByValTStr, SizeConst = 260)]
    public string szExeFile;
  }

  [DllImport("kernel32.dll", SetLastError = true)]
  static extern IntPtr CreateToolhelp32Snapshot(uint dwFlags, uint th32ProcessID);
  [DllImport("kernel32.dll", CharSet = CharSet.Unicode, SetLastError = true)]
  static extern bool Process32First(IntPtr hSnapshot, ref PROCESSENTRY32 lppe);
  [DllImport("kernel32.dll", CharSet = CharSet.Unicode, SetLastError = true)]
  static extern bool Process32Next(IntPtr hSnapshot, ref PROCESSENTRY32 lppe);
  [DllImport("kernel32.dll", SetLastError = true)]
  public static extern bool CloseHandle(IntPtr hObject);

  public static int[] GetDescendantProcessIds(int rootPid) {
    var parents = new Dictionary<int, int>();
    IntPtr snapshot = CreateToolhelp32Snapshot(0x00000002, 0);
    if (snapshot != IntPtr.Zero && snapshot != new IntPtr(-1)) {
      try {
        var entry = new PROCESSENTRY32();
        entry.dwSize = (uint)Marshal.SizeOf(typeof(PROCESSENTRY32));
        if (Process32First(snapshot, ref entry)) {
          do {
            parents[(int)entry.th32ProcessID] = (int)entry.th32ParentProcessID;
          } while (Process32Next(snapshot, ref entry));
        }
      } finally {
        CloseHandle(snapshot);
      }
    }
    var allowed = new HashSet<int>();
    allowed.Add(rootPid);
    bool changed = true;
    while (changed) {
      changed = false;
      foreach (var pair in parents) {
        if (!allowed.Contains(pair.Key) && allowed.Contains(pair.Value)) {
          allowed.Add(pair.Key);
          changed = true;
        }
      }
    }
    var result = new int[allowed.Count];
    allowed.CopyTo(result);
    return result;
  }
}

public class NiimDeskTokenInfo {
  public bool isAdmin { get; set; }
  public bool adminGroupPresent { get; set; }
  public bool adminGroupEnabled { get; set; }
  public bool isElevated { get; set; }
  public string integrityLevel { get; set; }
  public string integritySid { get; set; }
  public int elevationType { get; set; }
  public string elevationTypeName { get; set; }
  public string userSid { get; set; }
}

public class NiimDeskLaunchResult {
  public int pid { get; set; }
  public NiimDeskTokenInfo token { get; set; }
  public bool usedFallback { get; set; }
}

public static class NiimDeskToken {
  [StructLayout(LayoutKind.Sequential, CharSet = CharSet.Unicode)]
  struct STARTUPINFO {
    public int cb;
    public string lpReserved;
    public string lpDesktop;
    public string lpTitle;
    public int dwX;
    public int dwY;
    public int dwXSize;
    public int dwYSize;
    public int dwXCountChars;
    public int dwYCountChars;
    public int dwFillAttribute;
    public int dwFlags;
    public short wShowWindow;
    public short cbReserved2;
    public IntPtr lpReserved2;
    public IntPtr hStdInput;
    public IntPtr hStdOutput;
    public IntPtr hStdError;
  }

  [StructLayout(LayoutKind.Sequential)]
  struct PROCESS_INFORMATION {
    public IntPtr hProcess;
    public IntPtr hThread;
    public uint dwProcessId;
    public uint dwThreadId;
  }

  [StructLayout(LayoutKind.Sequential)]
  struct LUID {
    public uint LowPart;
    public int HighPart;
  }

  [StructLayout(LayoutKind.Sequential)]
  struct LUID_AND_ATTRIBUTES {
    public LUID Luid;
    public uint Attributes;
  }

  [StructLayout(LayoutKind.Sequential)]
  struct TOKEN_PRIVILEGES {
    public uint PrivilegeCount;
    public LUID_AND_ATTRIBUTES Privileges;
  }

  [DllImport("kernel32.dll")]
  static extern IntPtr GetCurrentProcess();
  [DllImport("kernel32.dll", SetLastError = true)]
  static extern IntPtr OpenProcess(uint dwDesiredAccess, bool bInheritHandle, int dwProcessId);
  [DllImport("advapi32.dll", SetLastError = true)]
  static extern bool OpenProcessToken(IntPtr ProcessHandle, uint DesiredAccess, out IntPtr TokenHandle);
  [DllImport("advapi32.dll", SetLastError = true)]
  static extern bool GetTokenInformation(IntPtr TokenHandle, int TokenInformationClass, IntPtr TokenInformation, int TokenInformationLength, out int ReturnLength);
  [DllImport("advapi32.dll", SetLastError = true, CharSet = CharSet.Unicode)]
  static extern bool ConvertSidToStringSidW(IntPtr Sid, out IntPtr StringSid);
  [DllImport("kernel32.dll")]
  static extern IntPtr LocalFree(IntPtr hMem);
  [DllImport("advapi32.dll")]
  static extern bool SaferCreateLevel(uint dwScopeId, uint dwLevelId, uint OpenFlags, out IntPtr pLevelHandle, IntPtr lpReserved);
  [DllImport("advapi32.dll", SetLastError = true)]
  static extern bool SaferComputeTokenFromLevel(IntPtr LevelHandle, IntPtr InAccessToken, out IntPtr OutAccessToken, uint dwFlags, IntPtr lpReserved);
  [DllImport("advapi32.dll", SetLastError = true)]
  static extern bool SaferCloseLevel(IntPtr hLevelHandle);
  [DllImport("advapi32.dll", SetLastError = true)]
  static extern bool DuplicateTokenEx(IntPtr hExistingToken, uint dwDesiredAccess, IntPtr lpTokenAttributes, int ImpersonationLevel, int TokenType, out IntPtr phNewToken);
  [DllImport("advapi32.dll", SetLastError = true, CharSet = CharSet.Unicode)]
  static extern bool CreateProcessWithTokenW(IntPtr hToken, uint dwLogonFlags, string lpApplicationName, StringBuilder lpCommandLine, uint dwCreationFlags, IntPtr lpEnvironment, string lpCurrentDirectory, ref STARTUPINFO lpStartupInfo, out PROCESS_INFORMATION lpProcessInformation);
  [DllImport("advapi32.dll", SetLastError = true, CharSet = CharSet.Unicode)]
  static extern bool CreateProcessAsUserW(IntPtr hToken, string lpApplicationName, StringBuilder lpCommandLine, IntPtr lpProcessAttributes, IntPtr lpThreadAttributes, bool bInheritHandles, uint dwCreationFlags, IntPtr lpEnvironment, string lpCurrentDirectory, ref STARTUPINFO lpStartupInfo, out PROCESS_INFORMATION lpProcessInformation);
  [DllImport("advapi32.dll", SetLastError = true, CharSet = CharSet.Unicode)]
  static extern bool LookupPrivilegeValueW(string lpSystemName, string lpName, out LUID lpLuid);
  [DllImport("advapi32.dll", SetLastError = true)]
  static extern bool AdjustTokenPrivileges(IntPtr TokenHandle, bool DisableAllPrivileges, ref TOKEN_PRIVILEGES NewState, int BufferLength, IntPtr PreviousState, IntPtr ReturnLength);

  static string SidToString(IntPtr sid) {
    if (sid == IntPtr.Zero) return "";
    IntPtr text;
    if (!ConvertSidToStringSidW(sid, out text)) return "";
    try {
      return Marshal.PtrToStringUni(text) ?? "";
    } finally {
      LocalFree(text);
    }
  }

  static string MapIntegrity(string sid) {
    switch (sid) {
      case "S-1-16-4096": return "Low";
      case "S-1-16-8192": return "Medium";
      case "S-1-16-8448": return "MediumPlus";
      case "S-1-16-12288": return "High";
      case "S-1-16-16384": return "System";
      case "S-1-16-20480": return "ProtectedProcess";
      default: return sid;
    }
  }

  static string MapElevationType(int value) {
    switch (value) {
      case 1: return "Default";
      case 2: return "Full";
      case 3: return "Limited";
      default: return "Unknown";
    }
  }

  public static NiimDeskTokenInfo InspectToken(IntPtr token) {
    var info = new NiimDeskTokenInfo {
      integrityLevel = "",
      integritySid = "",
      elevationTypeName = "Unknown",
      userSid = ""
    };
    int needed = 0;
    // TokenElevation (20)
    GetTokenInformation(token, 20, IntPtr.Zero, 0, out needed);
    if (needed >= 4) {
      IntPtr buffer = Marshal.AllocHGlobal(needed);
      try {
        if (GetTokenInformation(token, 20, buffer, needed, out needed)) {
          info.isElevated = Marshal.ReadInt32(buffer) != 0;
        }
      } finally { Marshal.FreeHGlobal(buffer); }
    }
    // TokenElevationType (18)
    needed = 0;
    GetTokenInformation(token, 18, IntPtr.Zero, 0, out needed);
    if (needed >= 4) {
      IntPtr buffer = Marshal.AllocHGlobal(needed);
      try {
        if (GetTokenInformation(token, 18, buffer, needed, out needed)) {
          info.elevationType = Marshal.ReadInt32(buffer);
          info.elevationTypeName = MapElevationType(info.elevationType);
        }
      } finally { Marshal.FreeHGlobal(buffer); }
    }
    // TokenUser (1)
    needed = 0;
    GetTokenInformation(token, 1, IntPtr.Zero, 0, out needed);
    if (needed > 0) {
      IntPtr buffer = Marshal.AllocHGlobal(needed);
      try {
        if (GetTokenInformation(token, 1, buffer, needed, out needed)) {
          info.userSid = SidToString(Marshal.ReadIntPtr(buffer, 0));
        }
      } finally { Marshal.FreeHGlobal(buffer); }
    }
    // TokenIntegrityLevel (25)
    needed = 0;
    GetTokenInformation(token, 25, IntPtr.Zero, 0, out needed);
    if (needed > 0) {
      IntPtr buffer = Marshal.AllocHGlobal(needed);
      try {
        if (GetTokenInformation(token, 25, buffer, needed, out needed)) {
          info.integritySid = SidToString(Marshal.ReadIntPtr(buffer, 0));
          info.integrityLevel = MapIntegrity(info.integritySid);
        }
      } finally { Marshal.FreeHGlobal(buffer); }
    }
    // TokenGroups (2)
    needed = 0;
    GetTokenInformation(token, 2, IntPtr.Zero, 0, out needed);
    if (needed > 0) {
      IntPtr buffer = Marshal.AllocHGlobal(needed);
      try {
        if (GetTokenInformation(token, 2, buffer, needed, out needed)) {
          uint count = (uint)Marshal.ReadInt32(buffer, 0);
          int offset = IntPtr.Size == 8 ? 8 : 4;
          int stride = IntPtr.Size * 2;
          for (int i = 0; i < (int)count; i++) {
            int baseOffset = offset + i * stride;
            IntPtr sid = Marshal.ReadIntPtr(buffer, baseOffset);
            uint attributes = (uint)Marshal.ReadInt32(buffer, baseOffset + IntPtr.Size);
            string sidText = SidToString(sid);
            if (sidText == "S-1-5-32-544") {
              info.adminGroupPresent = true;
              bool enabled = (attributes & 0x00000004u) != 0;
              bool denyOnly = (attributes & 0x00000010u) != 0;
              info.adminGroupEnabled = enabled && !denyOnly;
            }
          }
        }
      } finally { Marshal.FreeHGlobal(buffer); }
    }
    info.isAdmin = info.adminGroupEnabled || info.isElevated;
    return info;
  }

  public static NiimDeskTokenInfo InspectCurrentProcess() {
    IntPtr token;
    if (!OpenProcessToken(GetCurrentProcess(), 0x0008, out token)) {
      throw new Win32Exception(Marshal.GetLastWin32Error());
    }
    try { return InspectToken(token); } finally { CloseHandle(token); }
  }

  public static NiimDeskTokenInfo InspectProcess(int pid) {
    IntPtr process = OpenProcess(0x1000, false, pid);
    if (process == IntPtr.Zero) {
      throw new Win32Exception(Marshal.GetLastWin32Error(), "OpenProcess failed for pid " + pid);
    }
    try {
      IntPtr token;
      if (!OpenProcessToken(process, 0x0008, out token)) {
        throw new Win32Exception(Marshal.GetLastWin32Error(), "OpenProcessToken failed for pid " + pid);
      }
      try { return InspectToken(token); } finally { CloseHandle(token); }
    } finally { CloseHandle(process); }
  }

  static void EnablePrivilege(string name) {
    IntPtr token;
    if (!OpenProcessToken(GetCurrentProcess(), 0x0020 | 0x0008, out token)) return;
    try {
      LUID luid;
      if (!LookupPrivilegeValueW(null, name, out luid)) return;
      TOKEN_PRIVILEGES privileges = new TOKEN_PRIVILEGES();
      privileges.PrivilegeCount = 1;
      privileges.Privileges.Luid = luid;
      privileges.Privileges.Attributes = 0x00000002;
      AdjustTokenPrivileges(token, false, ref privileges, Marshal.SizeOf(typeof(TOKEN_PRIVILEGES)), IntPtr.Zero, IntPtr.Zero);
    } finally { CloseHandle(token); }
  }

  static IntPtr BuildEnvironmentBlock() {
    var vars = Environment.GetEnvironmentVariables();
    var keys = new List<string>();
    foreach (DictionaryEntry entry in vars) keys.Add((string)entry.Key);
    keys.Sort(StringComparer.OrdinalIgnoreCase);
    var builder = new StringBuilder();
    foreach (string key in keys) {
      builder.Append(key);
      builder.Append('=');
      builder.Append((string)vars[key]);
      builder.Append('\0');
    }
    builder.Append('\0');
    byte[] bytes = Encoding.Unicode.GetBytes(builder.ToString());
    IntPtr block = Marshal.AllocHGlobal(bytes.Length + 2);
    Marshal.Copy(bytes, 0, block, bytes.Length);
    Marshal.WriteByte(block, bytes.Length, 0);
    Marshal.WriteByte(block, bytes.Length + 1, 0);
    return block;
  }

  public static NiimDeskLaunchResult LaunchRestricted(string application, string workingDirectory) {
    IntPtr currentToken = IntPtr.Zero;
    IntPtr level = IntPtr.Zero;
    IntPtr rawToken = IntPtr.Zero;
    IntPtr primaryToken = IntPtr.Zero;
    IntPtr envBlock = IntPtr.Zero;
    try {
      if (!OpenProcessToken(GetCurrentProcess(), 0x0001 | 0x0002 | 0x0008, out currentToken)) {
        throw new Win32Exception(Marshal.GetLastWin32Error(), "OpenProcessToken failed");
      }
      if (!SaferCreateLevel(2, 0x20000, 1, out level, IntPtr.Zero)) {
        throw new Win32Exception(Marshal.GetLastWin32Error(), "SaferCreateLevel(SAFER_LEVELID_NORMALUSER) failed");
      }
      if (!SaferComputeTokenFromLevel(level, currentToken, out rawToken, 0, IntPtr.Zero)) {
        throw new Win32Exception(Marshal.GetLastWin32Error(), "SaferComputeTokenFromLevel failed");
      }
      SaferCloseLevel(level);
      level = IntPtr.Zero;
      NiimDeskTokenInfo createdInfo = InspectToken(rawToken);
      if (createdInfo.isAdmin || createdInfo.isElevated || createdInfo.integrityLevel != "Medium") {
        throw new InvalidOperationException(
          "Restricted token is not an ordinary non-admin Medium-integrity token: admin=" + createdInfo.isAdmin +
          ", elevated=" + createdInfo.isElevated + ", integrity=" + createdInfo.integrityLevel);
      }
      if (!DuplicateTokenEx(rawToken, 0xF01FF, IntPtr.Zero, 2, 1, out primaryToken)) {
        throw new Win32Exception(Marshal.GetLastWin32Error(), "DuplicateTokenEx failed");
      }
      NiimDeskTokenInfo primaryInfo = InspectToken(primaryToken);
      if (primaryInfo.isAdmin || primaryInfo.isElevated || primaryInfo.integrityLevel != "Medium") {
        throw new InvalidOperationException(
          "Duplicated child token is not an ordinary non-admin Medium-integrity token: admin=" + primaryInfo.isAdmin +
          ", elevated=" + primaryInfo.isElevated + ", integrity=" + primaryInfo.integrityLevel);
      }
      EnablePrivilege("SeImpersonatePrivilege");
      EnablePrivilege("SeAssignPrimaryTokenPrivilege");
      EnablePrivilege("SeIncreaseQuotaPrivilege");
      envBlock = BuildEnvironmentBlock();
      STARTUPINFO startup = new STARTUPINFO();
      startup.cb = Marshal.SizeOf(typeof(STARTUPINFO));
      PROCESS_INFORMATION processInfo = new PROCESS_INFORMATION();
      StringBuilder command = new StringBuilder("\"" + application + "\"");
      const uint flags = 0x00000400; // CREATE_UNICODE_ENVIRONMENT
      bool ok = CreateProcessWithTokenW(primaryToken, 0, application, command, flags, envBlock, workingDirectory, ref startup, out processInfo);
      int firstError = Marshal.GetLastWin32Error();
      bool usedFallback = false;
      if (!ok) {
        command = new StringBuilder("\"" + application + "\"");
        ok = CreateProcessAsUserW(primaryToken, application, command, IntPtr.Zero, IntPtr.Zero, false, flags, envBlock, workingDirectory, ref startup, out processInfo);
        if (!ok) {
          throw new Win32Exception(Marshal.GetLastWin32Error(),
            "CreateProcessWithTokenW failed (" + firstError + ") and CreateProcessAsUserW failed");
        }
        usedFallback = true;
      }
      try { CloseHandle(processInfo.hThread); } catch {}
      try { CloseHandle(processInfo.hProcess); } catch {}
      return new NiimDeskLaunchResult { pid = (int)processInfo.dwProcessId, token = primaryInfo, usedFallback = usedFallback };
    } finally {
      if (envBlock != IntPtr.Zero) Marshal.FreeHGlobal(envBlock);
      if (primaryToken != IntPtr.Zero) CloseHandle(primaryToken);
      if (rawToken != IntPtr.Zero) CloseHandle(rawToken);
      if (level != IntPtr.Zero) SaferCloseLevel(level);
      if (currentToken != IntPtr.Zero) CloseHandle(currentToken);
    }
  }
}
"@
}

function Get-ProcessNameSafe([int]$procId) {
  try {
    $p = Get-Process -Id $procId -ErrorAction Stop
    return $p.ProcessName
  } catch {
    return ""
  }
}

function Get-DescriptionTree([long]$hwnd) {
  $result = New-Object System.Collections.ArrayList
  try {
    $root = [System.Windows.Automation.AutomationElement]::FromHandle([IntPtr]$hwnd)
    if ($null -eq $root) { return $result }
    $all = $root.FindAll(
      [System.Windows.Automation.TreeScope]::Descendants,
      [System.Windows.Automation.Condition]::TrueCondition
    )
    $limit = [Math]::Min($all.Count, 240)
    for ($i = 0; $i -lt $limit; $i++) {
      $el = $all.Item($i)
      try {
        [void]$result.Add([pscustomobject]@{
          name = [string]$el.Current.Name
          controlType = [string]$el.Current.ControlType.ProgrammaticName
          className = [string]$el.Current.ClassName
          automationId = [string]$el.Current.AutomationId
          enabled = [bool]$el.Current.IsEnabled
        })
      } catch {}
    }
  } catch {}
  return $result
}

function Send-Cancel-Button([long]$hwnd) {
  $candidatePatterns = @(
    "(?i)^(cancel|\u53d6\u6d88|\u95dc\u9589|\u9589\u3058\u308b|cancelar|annuler|abbrechen)$"
  )
  try {
    $root = [System.Windows.Automation.AutomationElement]::FromHandle([IntPtr]$hwnd)
    if ($null -eq $root) { return $false }
    $typeCondition = New-Object -TypeName System.Windows.Automation.PropertyCondition -ArgumentList @(
      [System.Windows.Automation.AutomationElement]::ControlTypeProperty,
      [System.Windows.Automation.ControlType]::Button
    )
    $enabledCondition = New-Object -TypeName System.Windows.Automation.PropertyCondition -ArgumentList @(
      [System.Windows.Automation.AutomationElement]::IsEnabledProperty,
      $true
    )
    $condition = New-Object -TypeName System.Windows.Automation.AndCondition -ArgumentList @(
      $typeCondition,
      $enabledCondition
    )
    $buttons = $root.FindAll([System.Windows.Automation.TreeScope]::Descendants, $condition)
    for ($i = 0; $i -lt $buttons.Count; $i++) {
      $button = $buttons.Item($i)
      $name = [string]$button.Current.Name
      foreach ($pattern in $candidatePatterns) {
        if ($name -match $pattern) {
          $invoke = $button.GetCurrentPattern([System.Windows.Automation.InvokePattern]::Pattern)
          $invoke.Invoke()
          return $true
        }
      }
    }
  } catch {}
  return $false
}

function Get-VisibleWindows {
  $windows = @()
  foreach ($window in [NiimDeskWin32]::ListVisibleWindows()) {
    $windows += [pscustomobject]@{
      hwnd = [long]$window.hwnd
      title = [string]$window.title
      className = [string]$window.className
      processId = [int]$window.processId
      processName = Get-ProcessNameSafe $window.processId
      bounds = @($window.left, $window.top, $window.right, $window.bottom)
    }
  }
  return $windows
}

try {
  switch ($Action) {
    "list-windows" {
      Get-VisibleWindows | ConvertTo-Json -Depth 5 -Compress
    }
    "window-info" {
      $matches = @()
      foreach ($window in (Get-VisibleWindows)) {
        if ($window.processId -eq $ProcessId) { $matches += $window }
      }
      $matches | ConvertTo-Json -Depth 5 -Compress
    }
    "serial-ports" {
      $ports = @()
      try {
        $ports = @([System.IO.Ports.SerialPort]::GetPortNames() | Sort-Object)
      } catch {
        $ports = @()
      }
      ConvertTo-Json -InputObject $ports -Compress
    }
    "environment" {
      $isAdmin = $false
      try {
        $identity = [Security.Principal.WindowsIdentity]::GetCurrent()
        $principal = New-Object -TypeName Security.Principal.WindowsPrincipal -ArgumentList @($identity)
        $isAdmin = $principal.IsInRole([Security.Principal.WindowsBuiltInRole]::Administrator)
      } catch {}
      $integrity = ""
      try {
        $who = & whoami.exe /groups 2>$null
        foreach ($line in $who) {
          if ($line -match "S-1-16-(\d+)") {
            if ($line -match "S-1-16-12288") { $integrity = "High" }
            elseif ($line -match "S-1-16-8192") { $integrity = "Medium" }
            elseif ($line -match "S-1-16-4096") { $integrity = "Low" }
            elseif ($line -match "S-1-16-16384") { $integrity = "System" }
          }
        }
      } catch {}
      $webview2 = $null
      $registryPaths = @(
        "HKLM:\SOFTWARE\WOW6432Node\Microsoft\EdgeUpdate\Clients\{F3017226-FE2A-4295-8BDF-00C3A9A7E4C5}",
        "HKLM:\SOFTWARE\Microsoft\EdgeUpdate\Clients\{F3017226-FE2A-4295-8BDF-00C3A9A7E4C5}",
        "HKCU:\Software\Microsoft\EdgeUpdate\Clients\{F3017226-FE2A-4295-8BDF-00C3A9A7E4C5}"
      )
      foreach ($key in $registryPaths) {
        try {
          $value = Get-ItemProperty -Path $key -ErrorAction Stop
          if ($value.pv) { $webview2 = [string]$value.pv; break }
        } catch {}
      }
      $tokenInfo = [NiimDeskToken]::InspectCurrentProcess()
      $currentProcess = [System.Diagnostics.Process]::GetCurrentProcess()
      $payload = [pscustomobject]@{
        userName = [string]$env:USERNAME
        computerName = [string]$env:COMPUTERNAME
        isAdmin = [bool]$isAdmin
        isElevated = [bool]$tokenInfo.isElevated
        elevationType = [string]$tokenInfo.elevationTypeName
        integrityLevel = $integrity
        tokenIntegrityLevel = [string]$tokenInfo.integrityLevel
        token = $tokenInfo
        sessionId = [int]$currentProcess.SessionId
        userInteractive = [bool][Environment]::UserInteractive
        osVersion = [string][System.Environment]::OSVersion.VersionString
        webview2RuntimeVersion = $webview2
        localAppData = [string]$env:LOCALAPPDATA
        appData = [string]$env:APPDATA
        temp = [string]$env:TEMP
      }
      $payload | ConvertTo-Json -Depth 6 -Compress
    }
    "token-info" {
      if ($ProcessId -le 0) { throw "token-info requires -ProcessId" }
      $process = Get-Process -Id $ProcessId -ErrorAction Stop
      $tokenInfo = [NiimDeskToken]::InspectProcess($ProcessId)
      $payload = [pscustomobject]@{
        processId = [int]$ProcessId
        processName = [string]$process.ProcessName
        sessionId = [int]$process.SessionId
        isAdmin = [bool]$tokenInfo.isAdmin
        isElevated = [bool]$tokenInfo.isElevated
        integrityLevel = [string]$tokenInfo.integrityLevel
        elevationType = [string]$tokenInfo.elevationTypeName
        adminGroupPresent = [bool]$tokenInfo.adminGroupPresent
        adminGroupEnabled = [bool]$tokenInfo.adminGroupEnabled
        userSid = [string]$tokenInfo.userSid
        token = $tokenInfo
      }
      $payload | ConvertTo-Json -Depth 6 -Compress
    }
    "launch-nonadmin" {
      if (-not $ExePath) { throw "launch-nonadmin requires -ExePath" }
      if (-not (Test-Path -LiteralPath $ExePath -PathType Leaf)) { throw "Executable not found: $ExePath" }
      if (-not $WorkingDirectory) { $WorkingDirectory = Split-Path -Parent $ExePath }
      if ($EnvironmentJson) {
        $envObject = $EnvironmentJson | ConvertFrom-Json
        if ($null -ne $envObject) {
          foreach ($property in $envObject.PSObject.Properties) {
            [Environment]::SetEnvironmentVariable([string]$property.Name, [string]$property.Value, "Process")
          }
        }
      }
      $result = [NiimDeskToken]::LaunchRestricted($ExePath, $WorkingDirectory)
      $child = $null
      try { $child = Get-Process -Id $result.pid -ErrorAction Stop } catch {}
      $sessionId = if ($null -ne $child) { [int]$child.SessionId } else { -1 }
      $runnerSessionId = [int][System.Diagnostics.Process]::GetCurrentProcess().SessionId
      $payload = [pscustomobject]@{
        pid = [int]$result.pid
        launcher = "safer-normal-user-restricted-token"
        usedFallback = [bool]$result.usedFallback
        createdToken = $result.token
        sessionId = $sessionId
        runnerSessionId = $runnerSessionId
        sessionMatchesRunner = ($sessionId -eq $runnerSessionId)
      }
      $payload | ConvertTo-Json -Depth 8 -Compress
    }
    "wait-cancel-chooser" {
      if ($ProcessId -le 0) { throw "wait-cancel-chooser requires -ProcessId so unrelated windows are never touched" }
      $baselineSet = @{}
      foreach ($value in ($Baseline -split ",")) {
        if ($value.Trim()) { $baselineSet[[long]$value.Trim()] = $true }
      }
      $serialPattern = "(?i)(serial|com port|\u4e32\u53e3|\u7aef\u53e3|select.*port|\u9009\u62e9.*\u7aef\u53e3|\u30b7\u30ea\u30a2\u30eb)"
      $deadline = (Get-Date).AddSeconds($TimeoutSeconds)
      $observed = @()
      $ignoredUnrelated = 0
      $found = $null
      while ((Get-Date) -lt $deadline) {
        $allowedSet = @{}
        foreach ($allowedPid in [NiimDeskWin32]::GetDescendantProcessIds($ProcessId)) {
          $allowedSet[[int]$allowedPid] = $true
        }
        $windows = @(Get-VisibleWindows)
        $observed = @()
        $ignoredUnrelated = 0
        foreach ($window in $windows) {
          if ($baselineSet.ContainsKey([long]$window.hwnd)) { continue }
          if (-not $allowedSet.ContainsKey([int]$window.processId)) {
            $ignoredUnrelated++
            continue
          }
          $tree = @(Get-DescriptionTree $window.hwnd)
          $names = @($tree | ForEach-Object { $_.name } | Where-Object { $_ -and $_.Trim().Length -gt 0 })
          $joined = ($window.title + "`n" + ($names -join "`n"))
          $hasCancel = $false
          $cancelName = $null
          foreach ($node in $tree) {
            if ($node.controlType -match "Button" -and $node.name -match "(?i)^(cancel|\u53d6\u6d88|\u95dc\u9589|\u9589\u3058\u308b|cancelar|annuler|abbrechen)$") {
              $hasCancel = $true
              $cancelName = $node.name
              break
            }
          }
          $entry = [pscustomobject]@{
            window = $window
            descendantNames = $names
            hasCancelButton = $hasCancel
            cancelButtonName = $cancelName
            matchesSerial = [bool]($joined -match $serialPattern)
          }
          $observed += $entry
          if ($entry.matchesSerial -and $entry.hasCancelButton) {
            $found = $entry
            break
          }
        }
        if ($null -ne $found) { break }
        Start-Sleep -Milliseconds 300
      }
      if ($null -eq $found) {
        $payload = [pscustomobject]@{
          found = $false
          canceled = $false
          observed = $observed
          baseline = @($baselineSet.Keys)
          scopedProcessId = $ProcessId
          ignoredUnrelatedWindows = $ignoredUnrelated
        }
        $payload | ConvertTo-Json -Depth 8 -Compress
        break
      }
      $tree = @(Get-DescriptionTree $found.window.hwnd)
      $canceled = $false
      $method = "none"
      $windowClosed = $false
      try {
        $canceled = Send-Cancel-Button $found.window.hwnd
        if ($canceled) { $method = "InvokePattern" }
      } catch {}
      for ($attempt = 0; $attempt -lt 35; $attempt++) {
        Start-Sleep -Milliseconds 100
        $stillVisible = $false
        foreach ($current in (Get-VisibleWindows)) {
          if ([long]$current.hwnd -eq [long]$found.window.hwnd) { $stillVisible = $true; break }
        }
        if (-not $stillVisible) { $windowClosed = $true; break }
        if ($attempt -eq 8 -and -not $canceled) {
          try {
            [void][NiimDeskWin32]::SetForegroundWindow([IntPtr]$found.window.hwnd)
            [System.Windows.Forms.SendKeys]::SendWait("{ESC}")
            $canceled = $true
            $method = "EscapeKey"
          } catch {}
        }
        if ($attempt -eq 18) {
          try {
            [void][NiimDeskWin32]::CloseWindow([long]$found.window.hwnd)
            $method = "$method+WM_CLOSE"
          } catch {}
        }
      }
      if (-not $canceled -and $windowClosed) {
        $canceled = $true
        $method = "WindowClosed"
      }
      $payload = [pscustomobject]@{
        found = $true
        canceled = [bool]$canceled
        windowClosed = [bool]$windowClosed
        cancelMethod = $method
        window = $found.window
        matchesSerial = [bool]$found.matchesSerial
        relatedProcess = $true
        scopedProcessId = $ProcessId
        ignoredUnrelatedWindows = $ignoredUnrelated
        cancelButtonName = $found.cancelButtonName
        descendantNames = @($tree | ForEach-Object { $_.name } | Where-Object { $_ -and $_.Trim().Length -gt 0 } | Select-Object -First 80)
      }
      $payload | ConvertTo-Json -Depth 8 -Compress
    }
    "close-window" {
      if ($ProcessId -le 0) { throw "close-window requires -ProcessId" }
      $process = Get-Process -Id $ProcessId -ErrorAction SilentlyContinue
      if ($null -eq $process) {
        $payload = [pscustomobject]@{
          method = "WM_CLOSE"
          pid = [int]$ProcessId
          posted = $false
          exited = $false
          alreadyExited = $true
          timedOut = $false
          processAlive = $false
          exitCode = $null
        }
        $payload | ConvertTo-Json -Compress
        break
      }
      $alreadyExited = $false
      try { $alreadyExited = [bool]$process.HasExited } catch { throw "close-window could not inspect process $ProcessId" }
      if ($alreadyExited) {
        $payload = [pscustomobject]@{
          method = "WM_CLOSE"
          pid = [int]$process.Id
          posted = $false
          exited = $false
          alreadyExited = $true
          timedOut = $false
          processAlive = $false
          exitCode = $null
        }
        $payload | ConvertTo-Json -Compress
        break
      }
      $processHandle = $null
      try { $processHandle = $process.Handle } catch { throw "close-window could not retain process handle $ProcessId" }
      if ($null -eq $processHandle -or -not ($processHandle -is [IntPtr]) -or $processHandle -eq [IntPtr]::Zero -or $processHandle -eq [IntPtr](-1)) {
        throw "close-window could not retain process handle $ProcessId"
      }
      $posted = $false
      try {
        $posted = [NiimDeskWin32]::CloseMainWindowOfProcess($ProcessId)
      } catch {}
      $exited = $false
      if ($posted) {
        try {
          $exited = $process.WaitForExit(8000)
        } catch {}
      }
      $processAlive = $true
      try { $processAlive = -not [bool]$process.HasExited } catch { $processAlive = $true }
      $exitCode = $null
      if ($exited) {
        $rawExitCode = $null
        try { $rawExitCode = $process.ExitCode } catch { $rawExitCode = $null }
        if (-not ($rawExitCode -is [int])) {
          throw "close-window could not read exit code for process $ProcessId"
        }
        $exitCode = $rawExitCode
      }
      $payload = [pscustomobject]@{
        method = "WM_CLOSE"
        pid = [int]$process.Id
        posted = [bool]$posted
        exited = [bool]$exited
        alreadyExited = $false
        timedOut = [bool]($posted -and -not $exited)
        processAlive = [bool]$processAlive
        exitCode = $exitCode
      }
      $payload | ConvertTo-Json -Compress
    }
    default { throw "Unknown action" }
  }
} catch {
  $payload = [pscustomobject]@{ error = [string]$_.Exception.Message }
  $payload | ConvertTo-Json -Compress
  exit 1
}
