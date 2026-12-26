# Markdown Viewer

本机只读 Markdown 阅读器。支持打开或拖入 `.md` 和 `.markdown` 文件，查看源码、代码块、表格、图片、Mermaid 与 PlantUML 图表。

## 阅读与续读

- 单击文档链接在当前标签打开。用 `Alt + ←` 和 `Alt + →` 往返，恢复离开时的位置。
- 按住 `Ctrl` 单击或用鼠标中键打开独立标签，同一文件可以分别阅读不同章节。用 `Ctrl + \` 切换预览与源码，`Ctrl + Shift + T` 重开刚关闭的标签。
- 启动时恢复标签、章节、模式与历史。从外部指定文件时，优先激活完整路径相同且最近读过的标签。从应用内主动打开文件则从文首开始。
- 宽窗分别显示文件和大纲，窄窗在左栏切换。点 `Aa` 调整排版，按 `F1` 查看快捷键。

[阅读实验室](samples/reading-lab.md) 包含长代码、宽表、图表和图片。最后一张图片故意缺失，用于检查缺图时后续章节能否正常显示。

## 开发

需要 Node.js、pnpm、Rust、Java，以及 Graphviz（PlantUML 渲染）。

PlantUML 使用仓库内 `src-tauri/resources/plantuml.jar`。Graphviz 需安装到本机，Windows 可用：

```bash
winget install --id Graphviz.Graphviz --exact
```

```bash
pnpm install
pnpm tauri dev -- --
```

### 验证

```bash
pnpm test
pnpm build
cargo test --manifest-path src-tauri/Cargo.toml
```

需要隔离测试会话，或 Windows 下 WebView2 报 `0x800700AA` 时，可在项目根目录打开单独的 PowerShell 窗口运行以下命令。开发进度和 WebView2 缓存会保存在 `src-tauri/target` 下，清理构建目录会一并清除这些测试数据。

```powershell
$devDir = (New-Item -ItemType Directory -Path .\src-tauri\target\reader-dev -Force).FullName
$env:MARKDOWN_VIEWER_DEV_DATA_DIR = Join-Path $devDir 'session'
$env:WEBVIEW2_USER_DATA_FOLDER = Join-Path $devDir 'webview'
$env:TEMP = $devDir
$env:TMP = $devDir
pnpm tauri dev -- --
```

`MARKDOWN_VIEWER_DEV_DATA_DIR` 仅在调试构建中生效。关闭这个 PowerShell 窗口后，其他终端仍使用默认路径。详见[开发方案与验收清单](docs/development-plan.md)和[独立交互预览](docs/interactive-preview.html)。
