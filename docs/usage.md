# NiimDesk

## 简体中文

- 选中文字，切到「竖排」。开启「自动高度」时，文字随输入向下排，回车在左边另起一列。拖动上下边框中点会固定列高，后续文字在放不下时向左换列。也可以关闭「自动高度」，在「排版与间距」中输入列高（mm）。重新开启会保留手动换列，并关闭自动缩字。
- 「铺满标签」会按当前标签或折幅一次性调整字号并居中。文字可以延伸到纸外，打印前请在预览中核对纸内内容。展开「颜色与背景」时，如有需要，右侧属性栏会滚动到两个色框都能看见的位置。

- 在表格中用 `$times` 指定每行张数。打印时还要乘以统一份数。若各行合计 7 张，统一份数为 2，则共打印 14 张。先在预览里核对所选行和总数。
- 在画布上选中元素后，按 Ctrl+D 创建副本。方向键移动 1 点，按住 Shift 移动 10 点。编组和解组请用编辑工具栏或右键菜单。Ctrl+S 打开保存窗口，Ctrl+Z 撤销，Ctrl+Shift+Z 重做。Mac 可用 Command 代替 Ctrl。
- 刷新前手动保存。清除站点数据或切换浏览器前导出可编辑的标签文件。PNG 只保留画面。分享前检查批量数据和自定义字体，仅嵌入获准分发的字体。只从可信来源导入文件。
- 在项目目录运行 `npm test` 和 `npm run check`。构建后可用 `npm run preview` 在本机检查。

[返回首页](../README.md)

## English

- Select text and choose Vertical text. With Auto height on, the column grows as you type. Press Enter to start a column on the left. Drag the top or bottom midpoint to fix the height and wrap text into more columns. You can also turn off Auto height and enter a column height in mm under Layout and spacing. Turning Auto height back on keeps manual breaks and turns off automatic shrinking.
- Fill label resizes and centers the text once within the label or current fold panel. Text can extend beyond the paper. Check the print preview to see what will print. When you open Color and background, the properties panel scrolls just enough to show both color controls.

- Each row’s `$times` is multiplied by the print dialog’s copy count. Seven labels across the selected rows become fourteen with two copies. Check the rows and total in preview.
- With a selection on the canvas, press Ctrl+D to duplicate. Arrow keys move one dot, or ten with Shift. Use the editing toolbar or context menu to group or ungroup. Ctrl+S opens Save, Ctrl+Z undoes, and Ctrl+Shift+Z redoes. On Mac, use Command in place of Ctrl.
- Save manually before reloading. Export editable labels before clearing site data or switching browsers. PNG exports keep only the image. Check batch data and custom fonts before sharing. Embed only fonts you can redistribute. Import files only from trusted sources.
- Run `npm test` and `npm run check` in the project directory. After building, use `npm run preview` to check the result locally.

[Back to the guide](../README.en.md)
