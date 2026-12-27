# Markdown Viewer

用于阅读本地技术文档的只读桌面应用。可以在同一份手册的两个标签里分别查看接口定义和调用示例，沿链接查阅其他文档，再回到离开时的段落。关闭窗口后，下次启动会恢复阅读现场。

[下载安装包](https://github.com/YuricreamHoshi/markdown_viewer/releases) · [快速启动](#快速启动) · [阅读与续读](#阅读与续读) · [快捷键](#快捷键) · [验证](#验证) · [桌面打包](#桌面打包)

## 快速启动

在仓库根目录使用 POSIX shell（`sh`）执行下列命令。Windows 可使用 Git Bash。开发环境需要满足以下条件。

- **Node.js 与 pnpm**。项目使用 Vite 8，Node.js 版本需满足 `^20.19.0 || >=22.12.0`。
- **Rust 与 Cargo**。使用支持 Rust 2024 edition 的稳定工具链，并准备好所在平台的 [Tauri 2 构建依赖](https://v2.tauri.app/start/prerequisites/)。Windows 需要 MSVC C++ 构建工具和 WebView2。
- **Java 与 Graphviz** 仅用于 [PlantUML](#plantuml)。阅读普通 Markdown 和查看 Mermaid 图表可以跳过这两项。

```sh
pnpm install --frozen-lockfile
pnpm tauri dev -- --
```

窗口打开后，按 `Ctrl+O` 选择文件，或将 `.md`、`.markdown` 文件拖入窗口。应用优先按 UTF-8 读取，支持 UTF-8 BOM，遇到无效的 UTF-8 时回退到 GBK。

也可以在启动时指定文件。第二个 `--` 后的参数会传给阅读器，使用绝对路径可避免工作目录变化影响定位。

```sh
pnpm tauri dev -- -- "$PWD/samples/index.md"
```

第一次试用可以从[示例首页](samples/index.md)进入「基础语法」，按 `Alt+←` 回到首页，再按住 `Ctrl` 单击「图表示例」。两个标签可以分别滚动。关闭窗口后，运行不带文件参数的启动命令，检查两个标签的进度。

## 阅读与续读

| 操作 | 阅读器的行为 |
| --- | --- |
| 单击正文中的 Markdown 链接 | 在当前标签打开。链接带有章节锚点时跳到该章节，后退可回到原文位置。 |
| 按住 `Ctrl` 单击或用中键点击文档链接、侧栏文件 | 新建独立标签。即使路径相同，阅读位置、预览或源码模式、前进后退历史也分别保存。 |
| 通过打开对话框、最近文件或拖放打开文档 | 在当前标签从文首开始。要继续原有进度，直接切回对应标签。 |
| 不带文件参数启动 | 恢复上次的标签顺序、活动标签、阅读位置、浏览历史、侧栏和窗口状态。 |
| 启动时传入文件路径 | 若上次会话中有多个完整路径相同的标签，激活最近阅读的一个。找不到匹配标签时新建标签。 |

宽窗口左侧列出当前目录的 Markdown 文件，右侧显示标题大纲。窄窗口可在左栏切换文件和大纲。通过工具栏的 `Aa` 调整排版。

按 `Ctrl+P` 搜索文件，用方向键选中结果，按 `Enter` 在当前标签打开，按 `Ctrl+Enter` 在新标签打开。用其他编辑器保存当前文件后，阅读器会自动刷新，也可以按 `F5` 手动刷新。

### 技术内容

- **代码**支持语法高亮、行号、折叠、自动换行和复制原文。切换到只读源码视图可查看完整 Markdown。
- **表格**可在正文内横向滚动，长表保留表头，参数表等会固定首列。复制表格后可直接粘贴到电子表格中。
- **图片和图表**可放大、缩小和拖动查看。支持 Mermaid 和 PlantUML，渲染失败时可查看源码并重试。

[阅读实验室](samples/reading-lab.md)把长代码、宽表和图表放在同一篇文档中。最后一张图片故意缺失，后面的章节应当仍可阅读。

### 快捷键

| 按键 | 操作 |
| --- | --- |
| `Ctrl+O` / `Ctrl+P` | 打开文件 / 从最近文件和同目录文件中快速查找 |
| `Ctrl+Shift+O` | 搜索并跳转到标题 |
| `Alt+←` / `Alt+→` | 在当前标签中后退 / 前进 |
| `Ctrl+Tab` / `Ctrl+Shift+Tab` | 切换到下一个 / 上一个标签 |
| `Ctrl+W` / `Ctrl+Shift+T` | 关闭当前标签 / 重开刚关闭的标签 |
| `Ctrl+\` | 切换预览和源码 |
| `Ctrl+F`，`F3` / `Shift+F3` | 文内查找，跳到下一处 / 上一处匹配 |
| `Ctrl+=` / `Ctrl+-` / `Ctrl+0` | 放大 / 缩小 / 重置字号 |
| `F1` | 查看全部快捷键 |

## 开发与构建

界面使用 React、TypeScript 和 Vite，位于 [src/](src/)。Tauri 桌面端使用 Rust，文件读取、监听、会话保存和 PlantUML 调用位于 [src-tauri/src/](src-tauri/src/)。

`pnpm tauri dev -- --` 会通过 [ensure-dev.mjs](scripts/ensure-dev.mjs) 启动或复用本机 `1420` 端口上的服务。若窗口显示了其他项目，请检查该端口是否已被占用。`pnpm dev` 单独启动 Vite，完整的本地文件和窗口操作需要在 Tauri 中验证。

### PlantUML

仓库已包含 [plantuml.jar](src-tauri/resources/plantuml.jar)。Windows 用户可用 `winget install --id Graphviz.Graphviz --exact` 安装 Graphviz。安装 Java 和 Graphviz 后，重新打开终端，检查两个程序是否可用。

```sh
java -version
dot -V
```

如果命令不在 `PATH` 中，可以设置 `JAVA_HOME` 指向 Java 安装目录，设置 `GRAPHVIZ_DOT` 指向 `dot` 可执行文件。Windows 还会检查 Graphviz 的默认安装目录。更改环境变量后重新启动应用，打开[图表示例](samples/diagrams.md)检查渲染结果。

### 验证

在仓库根目录分别运行前端测试、Rust 测试和前端生产构建。`pnpm build` 包含 TypeScript 类型检查，构建结果写入 `dist/`。

```sh
pnpm test
cargo test --manifest-path src-tauri/Cargo.toml
pnpm build
```

### 桌面关窗与重启验收

需要可显示原生窗口的桌面环境。在第一个终端启动 Vite，如果本项目的服务已经在运行，可以跳过这一步。

```sh
pnpm dev
```

在第二个终端进入同一仓库根目录，运行桌面测试。

```sh
cargo run --manifest-path src-tauri/Cargo.toml --example desktop_session
```

测试会创建临时文档和开发会话，自动关闭并重启多个进程。它会对照关窗前的界面、磁盘记录与重启后的界面，检查独立标签、滚动位置、跨文档历史、重开标签、主题、字号、侧栏和窗口位置。Windows 下还会模拟设置文件被锁定，验证读写重试和最大化状态恢复。

看到 `Desktop session test passed` 即表示通过。测试成功后会清理临时目录。若第一个终端的 Vite 仅用于本次验收，可按 `Ctrl+C` 停止。

### 隔离开发会话

要为调试版指定单独的设置目录，或排查 Windows WebView2 的 `0x800700AA` 错误，可在仓库根目录运行下面的命令。圆括号让环境变量只在子 shell 中生效。

```sh
(
    set -e
    dev_dir="$PWD/src-tauri/target/reader-dev"
    mkdir -p "$dev_dir"
    if command -v cygpath >/dev/null 2>&1; then
        dev_dir=$(cygpath -m "$dev_dir")
    fi
    export MARKDOWN_VIEWER_DEV_DATA_DIR="$dev_dir/session"
    export WEBVIEW2_USER_DATA_FOLDER="$dev_dir/webview"
    export TMPDIR="$dev_dir" TEMP="$dev_dir" TMP="$dev_dir"
    pnpm tauri dev -- --
)
```

`MARKDOWN_VIEWER_DEV_DATA_DIR` 仅在调试构建中生效，必须是绝对路径。应用启动时也会检查已有的备用记录。如果此前遇到过设置目录不可写的情况，可能会读到较新的备用会话。上例中的会话和缓存位于 `src-tauri/target/reader-dev/`，清理构建目录时会一并删除。

### 桌面打包

```sh
pnpm tauri build
```

Tauri 会先运行 `pnpm build`，再编译桌面应用并打包。默认情况下，当前平台的安装包位于 `src-tauri/target/release/bundle/`。

### 通过 GitHub Actions 发布

[Desktop release](https://github.com/YuricreamHoshi/markdown_viewer/actions/workflows/release.yml) 并行测试和构建 Windows、Linux 两个平台的 x64 安装包。要先试打包，可在工作流页面选择 **Run workflow**。手动运行仅生成可下载的构建产物，保留 7 天，不会发布版本。

发布时，先确认要交付的提交已推送到 `master`，再给该提交打版本标签。以下命令以 `v0.1.0` 为例，请按实际版本替换。

```sh
git switch master
git pull --ff-only origin master
tag=v0.1.0
git tag -a "$tag" -m "Markdown Viewer $tag"
git push origin "refs/tags/$tag"
```

- 推送 `v1.2.3` 或 `1.2.3` 会创建正式版，`v1.2.3-rc.1` 等带后缀的版本会标为预发布。仅在本地打标签不会触发工作流。
- 工作流用标签中的版本号覆盖本次 Tauri 构建配置，仓库内的版本文件保持不变。Windows MSI 内部版本使用纯数字部分。
- 两个平台都成功后，工作流会将 Windows 的 NSIS `.exe` 和 `.msi`、Linux 的 `.deb` 和 `.AppImage`，以及 `SHA256SUMS` 校验文件上传到 [GitHub Releases](https://github.com/YuricreamHoshi/markdown_viewer/releases)。安装包未做代码签名。
- 发布任务使用 GitHub 自动提供的 `GITHUB_TOKEN`，需要仓库允许工作流写入 `contents`。构建任务仅有仓库读取权限。

## 会话保存与恢复

阅读器将标签、文件路径、进度和偏好保存在应用数据目录的 `settings.json` 中。Windows 默认位置为 `%APPDATA%\com.markdownviewer.app\settings.json`。默认设置目录不可写时，应用会尝试备用目录，启动时也会检查备用记录。

- **文件暂时缺失**时，将文件放回原路径，当前标签会尝试自动恢复。也可以按 `F5` 重试。
- **启动时无法读取设置**时，先解除文件占用或恢复读取权限，再点「重新加载」。
- **关窗时无法保存进度**时，保留窗口，解决文件占用或权限问题后点「重试保存」。

更多设计细节见[开发方案与验收记录](docs/development-plan.md)。[交互预览](docs/interactive-preview.html)可直接用浏览器打开，无需启动开发服务。
