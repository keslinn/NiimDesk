<p align="center"><strong>简体中文</strong> · <a href="README.en.md">English</a></p>

<h1 align="center">
  <picture>
    <source media="(prefers-color-scheme: dark)" srcset="src/assets/niimdesk-logo-on-dark.svg">
    <img src="src/assets/niimdesk-logo.svg" width="256" alt="NiimDesk">
  </picture>
  <br>
  标签工作台
</h1>

<p align="center">在电脑浏览器里设计标签，预览黑白打印效果，通过 USB 串口或蓝牙直连精臣打印机。<br>支持在本机或内网部署，无需注册账号。</p>

<p align="center"><strong><a href="https://keslinn.github.io/NiimDesk/">在线体验&nbsp;&#x2197;&#xFE0E;</a></strong></p>

<p align="center">
  <img src="images/license.svg" alt="MIT License">
  <img src="images/preview.svg" alt="Development Preview">
  <img src="images/svelte.svg" alt="Svelte 5">
  <img src="images/typescript.svg" alt="TypeScript 5.9">
</p>

<p align="center"><a href="#核心特性">功能特性</a> · <a href="#打印机兼容性">兼容性</a> · <a href="#快速开始">快速开始</a> · <a href="#使用指南">使用指南</a> · <a href="#开发路线图">开发路线图</a> · <a href="#开源致谢">开源致谢</a></p>

![在 NiimDesk 中设计 50 × 30 毫米的桂花乌龙包装标签](images/niimdesk-zh.png)

## 核心特性

| 功能 | 可以做什么 |
| --- | --- |
| **可视化设计** | 拖放、缩放、旋转和对齐元素，按实际纸张尺寸排版。 |
| **打印机直连** | 通过 USB 串口或蓝牙连接精臣打印机，打印前查看黑白效果。 |
| **批量打印** | 导入 Excel 或 CSV，按行生成标签，分别指定打印份数。 |
| **动态内容** | 将表格字段、序列号和日期时间用于文字、条形码或二维码。 |
| **图片与 PDF** | 导入图片或 PDF，调整图像的黑白处理效果。 |
| **本地标签库** | 保存常用版式，导入或导出标签文件，方便复用和备份。 |
| **本地处理** | 无需注册账号，标签和表格数据在浏览器中处理。 |
| **自主部署** | 在本机或内网部署，断开公网后仍可编辑、预览和打印。 |
| **双语界面** | 在简体中文和英文之间切换。 |

## 打印机兼容性

以下机型均已使用 NiimDesk 连接并成功打印标签。

| 打印机型号 | 分辨率 | 实机打印 |
| --- | --- | --- |
| NIIMBOT M2_H | 300 DPI | 成功 |
| NIIMBOT B3S | 203 DPI | 成功 |
| NIIMBOT B3S_P | 203 DPI | 成功 |
| NIIMBOT B203 | 203 DPI | 成功 |

实际表现可能因硬件版本、固件和连接方式而异。欢迎通过 GitHub Issues 分享其他机型的测试结果，请注明型号、连接方式、操作系统和打印结果。

## 浏览器兼容性

建议使用桌面版 **Chrome** 或 **Edge**。设计和预览标签时可以先不连接打印机。

| 连接方式 | 使用条件 |
| --- | --- |
| USB 串口 | 浏览器支持 Web Serial，系统能识别打印机串口。 |
| 蓝牙 | 浏览器和操作系统支持 Web Bluetooth，电脑已开启蓝牙。 |

首次连接时，在浏览器弹出的设备列表中选择打印机并授权。如果某种连接方式不可用，可以尝试另一种。

## 快速开始

[在线体验 NiimDesk](https://keslinn.github.io/NiimDesk/)，无需安装或注册。建议使用桌面版 **Chrome** 或 **Edge**。

### 从源码运行

准备好 Git、Node.js（推荐 **24.x**）和 npm。已有源码时，在项目目录里从 `npm ci` 开始。

```sh
git clone https://github.com/keslinn/NiimDesk.git
cd NiimDesk
npm ci
npm run dev
```

用浏览器打开终端显示的本地地址，默认为 [http://localhost:5180](http://localhost:5180)。

### 构建与部署

```sh
npm run build
```

将生成的 `dist/` 目录中的文件部署到静态 Web 服务器。通过局域网连接打印机时，请使用浏览器信任的 **HTTPS** 地址。本机开发可使用 `localhost`。

## 使用指南

### 做一张标签

点击 **新建**，按实际标签纸设置宽度、高度和出纸方向。从左侧添加文字、图片、条码或二维码，拖动调整位置，在右侧修改样式。

需要连续编号或标注生产日期时，还可以插入序列号和日期时间。

排好版后，点击 **保存**。下次从 **标签库** 打开，就能继续编辑。

> **备份提醒**
>
> 标签库保存在当前浏览器中，换电脑或清理浏览器数据前，记得先导出备份。

### 用一张表批量打印

假设要给五款茶叶做包装标签。品牌和版式相同，只有品名、产地、净含量和编号不同。只需设计一次，把变化的内容交给表格填写。

1. 打开 **数据源**，导入 Excel（.xlsx）或 CSV 文件，勾选 **启用批量打印**。
2. 将品名、产地和净含量插入对应的文字框，把编号插入二维码和下方的文字框。
3. 如果每款需要的张数不同，在表格中加一列 `$times`。下图中，桂花乌龙和白牡丹各打 2 张，其余三款各打 1 张，合计 **7 张**。

![数据源中的五款茶叶及每款需要打印的张数](images/niimdesk-data-zh.png)

### 打印前逐张核对

点击 **打印** 打开预览，用左右箭头切换记录。下图切到了第 2 行，品名变为茉莉花茶，二维码和下方的编号也一起更新为 `TEA-0102`。

![茉莉花茶的单色打印预览，已选 5 行，共 7 张](images/niimdesk-print-zh.png)

预览时可以先不连接设备。准备出纸时，从编辑器右上角选择连接方式，连接打印机后再打开 **打印**，核对纸张类型、打印范围和总张数，确认后打印。

[打印份数、快捷键与备份](docs/usage.md#简体中文)

## 隐私与数据安全

- **本地处理** — NiimDesk 在浏览器里处理标签、图片和导入的表格，直接与打印机通信。无需把这些内容上传到云端。
- **自主保存** — 编辑中的内容不会自动保存。关闭或刷新页面前，请点击 **保存**。标签库与当前浏览器和访问地址关联。
- **按需分享** — 导出前检查是否包含批量数据或自定义字体，确认文件内容适合分享。
- **隐私保护** — 应用不含广告或用户行为追踪。自行部署时，Web 服务器可能按配置记录访问日志。

## 开发路线图

NiimDesk 目前处于开发预览阶段。接下来会优先验证实机打印效果，再完善标签的本地存储、共享和部署体验。

### 近期重点

- [ ] 在不同型号的精臣打印机上验证连接和打印效果
- [ ] 完善 Windows 平台兼容性测试
- [ ] 提高打印稳定性，改进异常提示和恢复流程
- [ ] 根据实际使用反馈，持续改善编辑器的操作体验

### 后续计划

- [ ] **本地文件夹管理** — 自选标签保存目录，方便备份和迁移。
- [ ] **标签纸背景** — 支持彩色标签纸和预印刷底图，方便在编辑时对齐内容。
- [ ] **局域网共享模板** — 通过 NAS 或自建服务器共享模板，可另存为个人副本。
- [ ] **Web 1.0 正式版** — 完善自部署说明和离线使用体验。
- [ ] **Windows 免安装版** — 提供可直接运行的桌面客户端。

> 开发计划会根据使用反馈和测试结果调整，具体功能以正式发布版本为准。

## 反馈与联系

涉及敏感信息时，请按[安全说明](SECURITY.md)私下报告。

- **问题反馈** · [提交问题](https://github.com/keslinn/NiimDesk/issues)
- **功能建议** · [分享想法](https://github.com/keslinn/NiimDesk/issues)
- **联系邮箱** · [keslinnn@icloud.com](mailto:keslinnn@icloud.com)
- **项目维护者** · [Keslinn](https://github.com/keslinn)

反馈打印问题时，请尽量提供打印机型号、操作系统和浏览器版本、连接方式（USB 或蓝牙），以及复现步骤和实际打印结果。

## 开源致谢

NiimDesk 是基于 LabelDesk 的独立项目。感谢以下开源项目及其贡献者。

| 项目 | 用途 |
| --- | --- |
| [LabelDesk](https://github.com/Keralots/LabelDesk) | 标签编辑器基础 |
| [NiimBlue](https://github.com/MultiMote/niimblue) | 标签元素、画布工具和图像处理 |
| [NiimBlueLib](https://github.com/MultiMote/niimbluelib) | 精臣打印机通信 |
| [Fabric.js](https://github.com/fabricjs/fabric.js) | 可视化画布 |
| [Svelte](https://github.com/sveltejs/svelte) | 前端界面 |
| [Vite](https://github.com/vitejs/vite) | 开发服务器与生产构建 |

## 开源许可证

NiimDesk 采用 **MIT 许可证**。你可以免费用于个人项目或企业内网，也可以修改、集成、再分发或出售软件，包括闭源收费的修改版。

### 使用与二次开发

- **保留声明** — 软件的所有副本或包含其实质性部分的副本，都须保留版权声明和 MIT 许可声明。最简单的做法是随软件附上完整的 `LICENSE` 文件。
- **遵守第三方许可** — 使用或分发第三方代码、字体和图标时，请遵守各自的许可证并保留所需声明。详见[第三方声明](THIRD_PARTY_NOTICES.md)。
- **注明来源（可选）** — 欢迎在项目介绍中写明“基于 [NiimDesk](https://github.com/keslinn/NiimDesk) 开发”，方便用户找到原项目。

### 名称与 Logo 使用规则

介绍 NiimDesk、编写教程或展示原版截图时，可以使用项目名称和原版 Logo。企业内部部署可以保留原有标识。

对外发布修改版时，请清楚标明修改版及其维护者，建议使用自己的名称和 Logo。未经许可，请勿使用 NiimDesk 名称或 Logo 暗示该版本由 NiimDesk 团队发布、认可或提供支持。

### 版权与免责声明

```text
Copyright (c) 2026 Rafal Stolarek
Copyright (c) 2026 Keslinn (NiimDesk contributions)
```

Keslinn 的声明仅适用于其拥有版权的新增贡献。NiimDesk 是独立项目，与精臣（NIIMBOT）官方无隶属关系。软件按现状提供，不附带任何担保。批量打印前，建议先试印一张，核对内容、尺寸和条码可读性。

<details>
<summary>查看 MIT 许可证英文原文</summary>

```text
MIT License

Copyright (c) 2026 Rafal Stolarek
Copyright (c) 2026 Keslinn (NiimDesk contributions)

Permission is hereby granted, free of charge, to any person obtaining a copy
of this software and associated documentation files (the "Software"), to deal
in the Software without restriction, including without limitation the rights
to use, copy, modify, merge, publish, distribute, sublicense, and/or sell
copies of the Software, and to permit persons to whom the Software is
furnished to do so, subject to the following conditions:

The above copyright notice and this permission notice shall be included in all
copies or substantial portions of the Software.

THE SOFTWARE IS PROVIDED "AS IS", WITHOUT WARRANTY OF ANY KIND, EXPRESS OR
IMPLIED, INCLUDING BUT NOT LIMITED TO THE WARRANTIES OF MERCHANTABILITY,
FITNESS FOR A PARTICULAR PURPOSE AND NONINFRINGEMENT. IN NO EVENT SHALL THE
AUTHORS OR COPYRIGHT HOLDERS BE LIABLE FOR ANY CLAIM, DAMAGES OR OTHER
LIABILITY, WHETHER IN AN ACTION OF CONTRACT, TORT OR OTHERWISE, ARISING FROM,
OUT OF OR IN CONNECTION WITH THE SOFTWARE OR THE USE OR OTHER DEALINGS IN THE
SOFTWARE.
```

</details>
