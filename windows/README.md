# NiimDesk Windows 免安装封装（v0.1.0）

本目录是 `NiimDesk` v0.1.0 Windows x64 双版本预发布的全部封装源码、自动化测试与发布工作流。它不修改 Web 编辑器（`src/`、`index.html`、`vite.config.ts` 等），不写入现有 `dist/`，也不改变普通 CI 与 Pages 工作流。

## 两个版本 / Two editions

| | 标准版 Standard | 原生串口版 Native |
| --- | --- | --- |
| 前端 | 与未改动的 Web 源码一致，由 Vite 直接构建 | 将 Web 源码复制到隔离的 `windows/.stage/native` 后，仅通过 `windows/native/vite-plugin.mjs` 注入原生适配器和选择器 |
| USB 通道 | WebView2 内的 Web Serial 浏览器选择流程 | Windows 原生 COM 端口，保留原有原生选择器 |
| EXE | `NiimDesk.exe` | `NiimDesk-Native.exe` |
| ZIP | `NiimDesk-v0.1.0-Windows-x64.zip` | `NiimDesk-v0.1.0-Windows-x64-Native.zip` |
| Tauri 标识 | `com.keslinn.niimdesk` | `com.keslinn.niimdesk.native` |
| 窗口标题 | `NiimDesk 0.1.0` | `NiimDesk Native 0.1.0` |
| 权限 | 仅 `core:default`；不注册任何自定义命令 | 仅主窗口允许 5 个 `serial_*` 命令 + `core:default`，仅限本地内容 |
| 全局 Tauri | 关闭 | 开启（仅用于本地 IPC 桥） |

两个版本各自使用独立的稳定数据目录（`%LOCALAPPDATA%\<identifier>`、`%APPDATA%\<identifier>`），可共存且不会覆盖早期测试包数据。两版之间的标签库不会自动互通；迁移请使用标签库 JSON 导出/导入。旧测试标识和诊断文件没有进入正式包。

## 目录 / Layout

- `standard/src-tauri/`、`native/src-tauri/`：共享同一套 Cargo workspace 与锁文件 `Cargo.lock`；共用 `shared/shell.rs`（WebView2 Runtime 缺失/启动失败双语提示）和 `shared/windows-app-manifest.xml`（`asInvoker` 普通权限、DPI 感知）。运行时仍以受限非管理员子令牌实际验证普通用户启动。
- `license-texts/`：Apache-2.0 与 MPL-2.0 标准许可文本；Rust 组件声明在 crate 未随包附带许可文件时使用这些文本及脚本内置的 MIT/BSD/ISC/0BSD/Unlicense/Zlib/BSL-1.0/Unicode-3.0 标准文本，无法覆盖的 SPDX 许可会让声明生成失败而不是静默遗漏。
- `native/frontend/windows-serial.ts`、`windows-serial.css`：复用并清理过的原生串口桥和原生选择器。
- `native/vite-plugin.mjs`、`vite.native.config.mjs`：仅原生构建使用的 Vite 插件与配置；`devices.ts` / `transports.ts` 只在隔离暂存副本中变换，构建结束删除暂存，仓库 Web 源码保持原样。插件先把暂存根目录和 Vite 模块 ID 两侧统一规范化为正斜杠（Windows 下忽略盘符/路径大小写）并去掉查询串，再比较作用域，因此 Windows 反斜杠根目录配合 Vite 正斜杠 ID/查询串也能只命中暂存内的两个真实适配模块，暂存外或相似前缀路径不会变换。原生隔离暂存同时只把 `index.html` meta CSP 的 `connect-src` 扩展为 `'self' https://ipc.localhost`，原生 Tauri 配置也只允许这一精确 HTTPS 本地 IPC 来源；标准版与 Web 的 `index.html` CSP 保持不变。
- `scripts/`：前端隔离构建、源码/工作流检查、ZIP/PE/许可/清单生成、Windows 运行时验证和草稿准备。
- `tests/`：`windows/vitest.config.ts` 下的封装与适配测试。
- `package/README-*.txt`、`release-notes/v0.1.0.md`、`LICENSE-NiimBlue`：随包双语说明、预发布说明与许可证。
- 忽略目录：`frontend/`、`.stage/`、`target/`、`**/gen/schemas/`。

## 本地定向验证 / Local verification

在 `LabelDesk-I7/` 根目录运行（不会触碰 `dist/`）：

```sh
node windows/scripts/verify-source.mjs
npx vitest run --config windows/vitest.config.ts
node windows/scripts/verify-frontends.mjs --evidence "$TMPDIR/windows-evidence/frontends.json"
```

根目录 `npm test` 的测试发现范围包含 `windows/tests/*.test.ts`；本机定向验证可只运行上列配置或指定测试文件，全量 Web 测试仍由主会话按项目规则执行。`verify-frontends.mjs` 在 `$TMPDIR` 中独立构建未改动 Web 基线、标准版与原生版，确认标准版与基线逐字节一致、原生版仅按预期改变入口/脚本/样式且实际构建出的原生 `index.html` 只新增精确的 `https://ipc.localhost` connect-src 来源，同时标准版产物不含原生桥或 `__TAURI__` 标记。

Windows runner 上由工作流额外执行：ZIP 解压后 PE/版本/资源/`asInvoker` 清单与产品/版本字符串检查；由于托管 Windows runner 本身是管理员，仅靠 `asInvoker` 不足以证明普通用户可运行，运行时验证会在交互会话中使用受限的非管理员子令牌（不创建账户、不修改系统设置）实际启动解压后的 EXE，并读取进程令牌校验；若子令牌或进程令牌仍为管理员、已提权或完整性级别不是 Medium，立即失败。运行时验证还核对真实 Tauri HTTPS 来源与页面 meta CSP（原生版 `connect-src` 精确为 `'self' https://ipc.localhost`，标准版保持 `'self'`；性能条目中的 `https://ipc.localhost` 仅视为本地 IPC 资源）、原生 `serial_ports` 真实 IPC、实际中英断开状态与原生选择器按钮标签、进程树范围内的真实 Web Serial 选择器取消、原生 COM 枚举/选择器取消、普通关闭重开数据持久化，以及两版默认数据目录共存检查；不会打开真实打印机或出纸。

正常关闭证据（B02）：桌面辅助脚本在投递前通过 `Get-Process` 保留仍存活进程的句柄并报告同一 PID，成功投递普通 `WM_CLOSE` 后必须在辅助程序等待（`WaitForExit(8000)`）内实际退出，且 `alreadyExited` 为 `false`、`exited` 为 `true`、`timedOut` 为 `false`、`processAlive` 为 `false`，并从该保留的进程句柄取得数值型 `exitCode` 恰好为 `0`。退出码非零（例如退出 17）、启动前已不存在或等待前已退出、`PostMessage` 失败、等待超时、以及超时后强制结束都不算正常关闭；Node 侧只校验辅助程序返回的原始证据，绝不再通过轮询进程消失来覆盖辅助程序的超时或失败结果。关闭结果保留原始辅助程序记录于嵌套 `closeAction`，直接字段与嵌套记录必须逐项真实一致；缺失、`null`、错误与矛盾证据都会被拒绝。标准版/原生版各自校验首次启动与重开两次关闭，共存验证校验 4 次退出（Standard 写入、Native 隔离写入、Standard 重开持久化、Native 重开持久化）；关闭证据保留在 `*-runtime.json` 与 `coexistence-runtime.json`，并在 `assemble-artifact.mjs` 组装最终产物及 `verify-artifact.mjs` 草稿前校验时再次强制验证（含关闭 PID 与对应启动 PID 一致），不再只看 `closed` 布尔值。失败清理仍会终止仍存活的进程，但任何强制终止都不会被记为正常关闭。

原生编译工具锁定（B03）：两个 Windows 构建作业在 `windows-2025` 上通过 `windows/scripts/configure-msvc.mjs` 使用 `vswhere` 只定位 Visual Studio 2022（17.x），枚举实际已安装的 MSVC v143 `14.44.*` 工具集并选取已安装版本（不假设固定补丁号），再通过 `VsDevCmd.bat`（找不到时回退 `vcvarsall.bat`）以精确 `-winsdk=10.0.26100.0` 与 `-vcvars_ver=<实际 14.44 补丁>` 初始化环境；校验实际选中的 `cl.exe`、`link.exe`、SDK `rc.exe` 及 `INCLUDE`/`LIB`/`PATH` 路径均属于该工具集和 SDK 10.0.26100.0，并通过 `GITHUB_ENV` 把实际路径固定到后续步骤环境：`CC` / `CC_x86_64_pc_windows_msvc` 指向所选 `cl.exe`，`RC` / `RC_x86_64_pc_windows_msvc` 指向所选 SDK `rc.exe`（`tauri-winres` 经 `embed-resource` 优先读取 `RC`/`RC_*` 环境变量，因此不会回退到注册表里其他 SDK 的 `rc.exe`），`CARGO_TARGET_X86_64_PC_WINDOWS_MSVC_LINKER` 指向所选 `link.exe`。`collect-environment.mjs` 记录实际选中的 Visual Studio 版本、工具集族/版本、`configuredVia`、SDK 版本与目录、`cl`/`link`/`rc` 的绝对路径、文件版本（`FileVersion`/`ProductVersion`）和 SHA-256，以及环境路径固定校验结果；`assemble-artifact.mjs` 在两个独立构建作业之间比较这些精确版本/哈希/工具集/SDK 是否完全一致，`verify-artifact.mjs` 在草稿准备前再次校验两版环境证据与 manifest 工具链记录一致。该锁定不改变既有触发、权限、固定 Action SHA 与只读构建边界。

## 自动化覆盖 / Automated coverage

- `tests/windows-serial.test.ts`：原生选择器选择/取消（中英）、实际标题/关闭/取消/连接/诊断标签、动态端口变化、诊断信息、真实 SDK 握手/打印/断开重连、实际单色 B1 打印任务的同一标签输出与份数一致、超额提交阻止、端口占用、握手超时、读失败先关原生句柄再通知 SDK、关闭失败重试、写入失败。
- `tests/native-adapter.test.ts`：仅原生构建的两处适配变换、重复/缺锚点拒绝、以 `node:path/win32` 驱动真实源文件的 Windows 反斜杠暂存根目录与正斜杠 Vite ID（含查询串、大小写/反斜杠变体）并进行作用域排除、隔离暂存仅给原生 `index.html` CSP 增加精确 `https://ipc.localhost` 且不改仓库 Web 入口、隔离暂存后原生分支使用 `WindowsSerialPort`、标准无 `__TAURI__` 时保留 Web Serial `requestPort` 路径。
- `tests/release-controls.test.ts`：源码/版本/权限/CSP/数据目录/许可证/双语文档静态检查（含原生/标准版 CSP 仅精确允许或保持 `https://ipc.localhost`/`'self'`、原生暂存与实际构建原生 HTML 校验、每个变体在同一 Cargo 目标目录于前端构建后运行 `cargo test --locked --release --lib`）；工作流触发器、固定 Action SHA（仅允许既有固定提交，拒绝新增第三方 Action）、最小权限、禁并发取消、禁密钥/自发布检查；作业级与步骤级守卫（`refs/heads/main` 与 `github.sha == inputs.commit`、全部 checkout 使用受信 `github.sha`、精确 Node `22.22.0` 与 `windows-2025`、两个构建作业均以 `14.44`/`10.0.26100.0` 环境调用 `configure-msvc.mjs` 且位于 Cargo 构建/测试与环境证据之前、`CARGO_TARGET_DIR` 不放入 job 级 env、run 脚本不做表达式插值、bash `set -euo pipefail` 失败传播、草稿写权限仅在受守卫作业且按顺序先验证、无 `continue-on-error`、preflight/draft 无需 `npm ci`）；dispatch 的分支/提交/工作流/run/标签冲突/CI 成功校验；草稿前构建 run 与产物校验。
- `tests/toolchain-lock.test.ts`：锁定 MSVC v143 14.44 族与 Windows SDK 10.0.26100.0 的环境解析/实际补丁选择、`CC`/`RC`/`CARGO_TARGET_X86_64_PC_WINDOWS_MSVC_LINKER` 环境固定与 `INCLUDE`/`LIB`/`PATH` 校验、越界工具集/SDK 拒绝、`cl`/`link`/`rc` 版本/哈希/SDK 证据校验，以及跨两版精确版本比较。
- `tests/runtime-close.test.ts`：正常关闭要求原始辅助记录证明同一存活 PID 成功投递 `WM_CLOSE`、在等待内退出且退出码为 0，并核对直接字段与嵌套 `closeAction` 一致；拒绝退出码 17、超时后进程消失（不以轮询覆盖）、缺失/`null`/矛盾证据、已退出 PID、投递失败、超时强退和回调失败，并用独立子进程复现超时强退路径；校验两版首次/重开关闭证据、共存 4 次退出证据及 PID 配对。
- `tests/release-artifacts.test.ts`：ZIP 读写/确定性/路径安全、PE 版本与清单解析、Rust 许可汇集与缺内嵌许可文件时的标准 SPDX 许可文本、打包内容与双语说明、不可变产物清单/校验和/篡改检测，以及运行时证据对非管理员令牌、交互会话、HTTPS/meta CSP（原生版精确 `'self' https://ipc.localhost`、标准版精确 `'self'`，拒绝其他来源与 http/ipc 形式）、仅本地 IPC 性能资源、真实 IPC、实际按钮/断开标签、产品版本、两版首次/重开及共存 4 次正常关闭证据、两版 MSVC/SDK 实际工具版本/哈希/manifest 一致性的强制校验（含各类关闭与工具链证据篡改回归）。
- 工作流 `tests` 任务还会运行现有 Web 代表性回归：`src/printer.print-path.test.ts`、`src/components/LibraryDialog.test.ts`、`src/App.automation.test.ts`、`src/App.topbar.test.ts`，覆盖预览/输出/份数、防重复打印、保存重开、导入与批量打印路径；全量 Web 测试/检查/构建由主会话按项目规则执行。

## 发布工作流 / Release controls

只允许手动 `workflow_dispatch`，不使用 `push`/`pull_request`/标签/定时触发。普通 CI 保持只读。

1. `Windows Release Build`（`.github/workflows/windows-build.yml`）输入 `version` 与完整 `commit`：
   - 所有作业 checkout 受信的 `github.sha`，不使用输入 `commit` 作为 checkout ref；`preflight` 作业在 checkout 前用作业级 `if` 要求 `github.ref == 'refs/heads/main' && github.sha == inputs.commit`，原始输入通过 env 映射而不直接插入 shell；验证步骤使用 `shell: bash` 与 `set -euo pipefail`，失败立即传播；
   - 要求从 `refs/heads/main` 触发、`github.sha`/`github.workflow_sha` 与目标提交一致、默认分支为 `main`、`main` 仍指向目标提交、无同名标签或 Release/草稿，且该提交的常规 CI 已成功；preflight 不依赖 `npm ci`，所需脚本只引用 Node 内置模块与仓库内文件；
   - 校验源码/版本/许可证/工作流固定提交；固定 Node `22.22.0`、Rust `1.90.0`，Windows 构建与组装作业固定 `windows-2025`，Linux 校验作业使用 `ubuntu-latest`；两个构建作业先通过 `configure-msvc.mjs` 锁定 Visual Studio 2022 MSVC v143 14.44 族与 Windows SDK 10.0.26100.0，并把实际选中的 `cl`/`link`/`rc` 路径写入环境；Lock 文件 `npm ci`、`cargo build --release --locked`；每个变体在前端构建完成后使用与 `cargo build` 相同的 `CARGO_TARGET_DIR` 运行 `cargo test --locked --release --lib`；`CARGO_TARGET_DIR` 放在 cargo 步骤的 step env 中（GitHub 上下文文档不允许 `jobs.<job_id>.env` 使用 `runner.temp`）；
   - Standard 与 Native 在独立 Windows runner 分别构建、打包、解压并运行真实 EXE 验证，`upload-artifact` 固定到 `bbbca2ddaa5d8feaa63e36b76fdaad77386f024f`（v7.0.0）且不可覆盖；
   - `assemble` 使用 `gh run download` 取回两个只读构建产物，重新校验 ZIP/PE/清单、两版运行关闭证据与两作业精确一致的 MSVC/SDK 工具版本/哈希，运行两版共存验证并校验 4 次正常关闭，生成 `SHA256SUMS.txt` 与 `release-manifest.json`，上传最终不可变产物。构建任务没有写权限。
2. `Windows Release Prepare Draft`（`.github/workflows/windows-prepare-draft.yml`）输入 `version`、`commit`、`run_id`：
   - 唯一的 `prepare-draft` 作业拥有 `contents: write`，并在 checkout 前用同样的作业级 `if` 要求 `refs/heads/main` 且 `github.sha == inputs.commit`；仍只 checkout `github.sha`，原始输入全部经 env 映射；验证步骤使用 `shell: bash` 与 `set -euo pipefail` 按顺序完成 dispatch/build run/source 校验、产物下载、产物校验后才创建草稿；
   - 校验同一提交、默认分支、目标构建 run 成功且上传了最终产物；再次检查标签/草稿冲突；
   - 使用 `gh run download` 下载产物，校验全部文件哈希、`SHA256SUMS.txt`、ZIP 内容与运行证据；
   - 用 `gh release create --draft --prerelease --target <commit>` 创建带双语说明和 3 个附件（两 ZIP + `SHA256SUMS.txt`）的草稿，回读校验草稿与附件字节后停止；**工作流从不发布草稿**，且不依赖 `npm ci`。
3. 主会话在完成成品核验与独立复核后，在 GitHub Releases 页面人工发布该草稿。源码同步、Actions 构建、草稿准备与最终公开发布各自受控。

## 已知本地未验证项 / Local gaps

- 本机（macOS）没有 Windows/Visual C++/Cargo 工具链，无法实际运行 `configure-msvc.mjs`/`collect-environment.mjs` 的 Windows PowerShell/VS 发现逻辑，也无法运行 WebView2 EXE 或执行 `desktop-ui.ps1` 中的 PowerShell/C# 令牌启动与 UIA 路径；环境解析、实际补丁选择、路径固定、工具证据校验与所有关闭证据分支在本地定向自测，真实 Visual Studio/MSVC/SDK 选择与编译、受限非管理员令牌启动、WebView2 启动、真实 Web Serial 选择器与原生枚举/共存验证由 GitHub Windows runner 执行。
- 没有真实打印机、云桌面、重定向串口或实印；真实设备连接/出纸和人工实机验收不在自动化范围内，运行时证据会明确记录 runner 的 COM 端口情况与未实测项。
- WebView2 Runtime 缺失时的启动提示通过共享 Rust 路径和静态检查验证，不会在 runner 上卸载运行时来制造失败；实际有运行时的启动由 unpacked EXE 验证。
