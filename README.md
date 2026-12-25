# Markdown Viewer

本机只读 Markdown 阅读器。支持打开/拖拽 `.md` 文件、文档跳转、Mermaid 与 PlantUML 图表。

## 开发

需要 Node.js、pnpm、Rust、Java，以及 Graphviz（PlantUML 渲染）。

PlantUML 使用仓库内 `src-tauri/resources/plantuml.jar`。Graphviz 需安装到本机，Windows 可用：

```bash
winget install --id Graphviz.Graphviz --exact
```

```bash
pnpm install
pnpm tauri dev
```
