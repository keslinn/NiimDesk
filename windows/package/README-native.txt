NiimDesk v0.1.0 · Windows x64 · NiimDesk Native 原生串口版（Native）
NiimDesk v0.1.0 · Windows x64 · NiimDesk Native serial edition

本包内容 / This package
=======================
- NiimDesk-Native.exe：原生串口版，直接使用 Windows 原生 COM 端口，不依赖
  浏览器 Web Serial 权限。
  NiimDesk-Native.exe: native serial edition using Windows COM ports directly,
  independent of browser Web Serial permissions.
- Notices/：LabelDesk、NiimBlue 及 JavaScript/Rust 第三方组件声明。
  Notices/: LabelDesk, NiimBlue, and JavaScript/Rust third-party notices.
- 本说明。 / This README.

启动 / Start
============
1. 将 ZIP 完整解压到一个普通文件夹，双击 NiimDesk-Native.exe。无需安装。
   Extract the whole ZIP into an ordinary folder and double-click
   NiimDesk-Native.exe. No installer is required.
2. 需要 Windows x64 和 Microsoft Edge WebView2 Runtime。若系统缺少运行时，
   启动时会弹出明确提示，请先安装或修复 WebView2 Runtime。
   Requires Windows x64 and the Microsoft Edge WebView2 Runtime. If the
   runtime is missing, a startup dialog tells you to install or repair it.
3. 使用「USB 连接」打开原生串口选择器。选择器动态枚举当前系统的 COM 端口，
   优先显示系统提供的型号与 COM 编号，无型号时回退到 COM 编号；选择后点击
   「连接」。取消不会打开或改动任何端口。
   Use "Connect USB" to open the native serial picker. It enumerates the
   current system COM ports dynamically, shows the system-reported model and
   COM number first and falls back to the COM number, then connects after you
   click "Connect". Cancelling never opens or changes a port.
4. 这是免安装、未数字签名的预发布版。Windows SmartScreen 可能提示未知发行商，
   请在核对文件校验值后选择继续。不要关闭系统安全防护，也不需要管理员权限。
   This is an unsigned, portable pre-release. SmartScreen may warn about an
   unknown publisher; verify the checksum before continuing. Do not disable
   security protections; administrator privileges are not required.

范围与限制 / Scope and limitations
==================================
- 原生串口版适用于 Web Serial 握手异常、云桌面或串口重定向环境；普通电脑首选
  标准版 NiimDesk-v0.1.0-Windows-x64.zip。
  The Native edition targets Web Serial handshake problems, cloud desktops and
  redirected serial environments; ordinary PCs should prefer the Standard
  edition in NiimDesk-v0.1.0-Windows-x64.zip.
- 蓝牙连接未作为本 Windows 版本承诺验证的功能；请以实际验证结果为准。
  Bluetooth connectivity is not promised for this Windows release; rely on
  verified results only.
- 数据目录 / Data directories: this build stores its WebView2 profile and
  window state under its own stable application identifier
  `com.keslinn.niimdesk.native` (%LOCALAPPDATA%\com.keslinn.niimdesk.native and
  %APPDATA%\com.keslinn.niimdesk.native). It is separate from the Standard
  build and from earlier test packages, so it does not overwrite their drafts.
- 原生版与标准版使用各自独立的数据目录，标签库不会自动互通。需要迁移标签时，
  请在标签库中导出 JSON 备份，再在另一版本导入。
  Native and Standard use separate application data directories and do not
  share their label library automatically. To move labels, export a JSON backup
  from the library and import it in the other edition.
- 本版未进行数字签名，也未完成真实打印机、云桌面或人工实机验收；自动化测试
  使用模拟设备以及真实系统枚举与取消路径。不要将本说明视为所有 Windows
  版本、机型或云桌面均可用的承诺。
  This release is unsigned and has not completed real-printer, cloud-desktop or
  manual hardware acceptance. Automated tests use simulated devices plus real
  system enumeration and cancel paths. Do not read this as a promise for every
  Windows version, printer model or cloud desktop.
- 问题反馈 / Feedback: https://github.com/keslinn/NiimDesk/issues

许可证 / Licenses
=================
NiimDesk is MIT-licensed. Full notices are in the Notices folder.
