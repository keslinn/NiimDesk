NiimDesk v0.1.0 · Windows x64 · 标准版（Standard）
NiimDesk v0.1.0 · Windows x64 · Standard edition

本包内容 / This package
=======================
- NiimDesk.exe：标准版，通过 WebView2 内的 Web Serial 连接 USB 串口打印机。
  NiimDesk.exe: standard edition using Web Serial inside WebView2 to reach USB
  serial printers.
- Notices/：LabelDesk、NiimBlue 及 JavaScript/Rust 第三方组件声明。
  Notices/: LabelDesk, NiimBlue, and JavaScript/Rust third-party notices.
- 本说明。 / This README.

启动 / Start
============
1. 将 ZIP 完整解压到一个普通文件夹，双击 NiimDesk.exe。无需安装。
   Extract the whole ZIP into an ordinary folder and double-click NiimDesk.exe.
   No installer is required.
2. 需要 Windows x64 和 Microsoft Edge WebView2 Runtime。若系统缺少运行时，
   启动时会弹出明确提示，请先安装或修复 WebView2 Runtime。
   Requires Windows x64 and the Microsoft Edge WebView2 Runtime. If the
   runtime is missing, a startup dialog tells you to install or repair it.
3. 使用「USB 连接」打开系统浏览器的串口选择器。选择设备并授权后连接；
   取消选择会直接回到未连接状态。
   Use "Connect USB" to open the system browser serial port chooser. Pick and
   authorize a device to connect; cancelling returns to the disconnected state.
4. 这是免安装、未数字签名的预发布版。Windows SmartScreen 可能提示未知发行商，
   请在核对文件校验值后选择继续。不要关闭系统安全防护，也不需要管理员权限。
   This is an unsigned, portable pre-release. SmartScreen may warn about an
   unknown publisher; verify the checksum before continuing. Do not disable
   security protections; administrator privileges are not required.

范围与限制 / Scope and limitations
==================================
- 标准版面向普通电脑；如果 Web Serial 握手异常、位于云桌面或串口重定向环境，
  请改用同版本的原生串口版 NiimDesk-v0.1.0-Windows-x64-Native.zip。
  The Standard build targets ordinary PCs. If Web Serial handshaking fails or
  you use a cloud desktop or redirected serial ports, use the Native build in
  NiimDesk-v0.1.0-Windows-x64-Native.zip instead.
- 蓝牙连接未作为本 Windows 版本承诺验证的功能；请以实际验证结果为准。
  Bluetooth connectivity is not promised for this Windows release; rely on
  verified results only.
- 数据目录 / Data directories: this build stores its WebView2 profile and
  window state under its own stable application identifier
  `com.keslinn.niimdesk` (%LOCALAPPDATA%\com.keslinn.niimdesk and
  %APPDATA%\com.keslinn.niimdesk). It is separate from the Native build and
  from earlier test packages, so it does not overwrite their drafts.
- 标准版与原生版使用各自独立的数据目录，标签库不会自动互通。需要迁移标签时，
  请在标签库中导出 JSON 备份，再在另一版本导入。
  Standard and Native use separate application data directories and do not
  share their label library automatically. To move labels, export a JSON backup
  from the library and import it in the other edition.
- 本版未进行数字签名，也未完成真实打印机、云桌面或人工实机验收；自动化测试
  使用模拟设备与真实系统枚举/选择器取消路径。不要将本说明视为所有 Windows
  版本、机型或云桌面均可用的承诺。
  This release is unsigned and has not completed real-printer, cloud-desktop or
  manual hardware acceptance. Automated tests use simulated devices plus real
  system enumeration/chooser-cancel paths. Do not read this as a promise for
  every Windows version, printer model or cloud desktop.
- 问题反馈 / Feedback: https://github.com/keslinn/NiimDesk/issues

许可证 / Licenses
=================
NiimDesk is MIT-licensed. Full notices are in the Notices folder.
