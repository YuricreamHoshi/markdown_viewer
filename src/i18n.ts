import type { ResolvedLanguage } from "./types";

const messages = {
  zh: {
    open: "打开",
    back: "后退",
    forward: "前进",
    refresh: "刷新",
    preview: "预览",
    source: "源码",
    outline: "大纲",
    files: "文件",
    recent: "最近文件",
    theme: "主题",
    themeSystem: "跟随系统",
    themeLight: "浅色",
    themeDark: "深色",
    language: "语言",
    languageSystem: "跟随系统",
    languageZh: "简体中文",
    languageEn: "English",
    settings: "设置",
    invertFigures: "深色模式反色图表",
    find: "查找",
    findPlaceholder: "在文档中查找",
    findNext: "下一个",
    findPrev: "上一个",
    findCount: "{current} / {total}",
    findNone: "无结果",
    close: "关闭",
    emptyTitle: "打开 Markdown 文件",
    emptyHint: "点击“打开”，或将一个 .md / .markdown 文件拖入窗口。",
    dropHint: "释放以打开文件",
    dropReject: "一次只能打开一个 .md 或 .markdown 文件。",
    missingFile: "找不到目标文件，已停留在当前文档。",
    openFailed: "无法打开文件。",
    unsupported: "只支持 .md 和 .markdown 文件。",
    plantumlJava: "缺少 Java，无法渲染 PlantUML。下面显示源码。",
    plantumlGraphviz: "缺少 Graphviz，无法渲染 PlantUML。下面显示源码。",
    plantumlJar: "找不到 plantuml.jar，无法渲染 PlantUML。下面显示源码。",
    plantumlFailed: "PlantUML 渲染失败。下面显示源码。",
    mermaidFailed: "Mermaid 渲染失败。下面显示源码。",
    noRecent: "没有最近文件",
    noFiles: "当前目录没有其他 Markdown 文件",
    zoomReset: "重置缩放",
    zoomIn: "放大",
    zoomOut: "缩小",
    appName: "Markdown Viewer",
    expand: "放大",
    actualSize: "1:1",
    exportSvg: "导出 SVG",
    copyPng: "复制 PNG",
    viewSource: "源码",
    hideSource: "隐藏源码",
    invert: "反色",
    resetView: "复位",
    copied: "已复制到剪贴板",
    copyFailed: "复制失败",
    closeTab: "关闭标签",
    editableSource: "可编辑源文件",
  },
  en: {
    open: "Open",
    back: "Back",
    forward: "Forward",
    refresh: "Refresh",
    preview: "Preview",
    source: "Source",
    outline: "Outline",
    files: "Files",
    recent: "Recent",
    theme: "Theme",
    themeSystem: "System",
    themeLight: "Light",
    themeDark: "Dark",
    language: "Language",
    languageSystem: "System",
    languageZh: "简体中文",
    languageEn: "English",
    settings: "Settings",
    invertFigures: "Invert figures in dark mode",
    find: "Find",
    findPlaceholder: "Find in document",
    findNext: "Next",
    findPrev: "Previous",
    findCount: "{current} / {total}",
    findNone: "No results",
    close: "Close",
    emptyTitle: "Open a Markdown file",
    emptyHint: "Click Open, or drag a single .md / .markdown file into the window.",
    dropHint: "Drop to open the file",
    dropReject: "Only one .md or .markdown file can be opened at a time.",
    missingFile: "The target file was not found. Staying on the current document.",
    openFailed: "Could not open the file.",
    unsupported: "Only .md and .markdown files are supported.",
    plantumlJava: "Java is missing, so PlantUML cannot be rendered. Source is shown below.",
    plantumlGraphviz: "Graphviz is missing, so PlantUML cannot be rendered. Source is shown below.",
    plantumlJar: "plantuml.jar was not found, so PlantUML cannot be rendered. Source is shown below.",
    plantumlFailed: "PlantUML rendering failed. Source is shown below.",
    mermaidFailed: "Mermaid rendering failed. Source is shown below.",
    noRecent: "No recent files",
    noFiles: "No other Markdown files in this folder",
    zoomReset: "Reset zoom",
    zoomIn: "Zoom in",
    zoomOut: "Zoom out",
    appName: "Markdown Viewer",
    expand: "Expand",
    actualSize: "1:1",
    exportSvg: "Export SVG",
    copyPng: "Copy PNG",
    viewSource: "Source",
    hideSource: "Hide source",
    invert: "Invert",
    resetView: "Reset",
    copied: "Copied to clipboard",
    copyFailed: "Copy failed",
    closeTab: "Close tab",
    editableSource: "Editable source",
  },
} as const;

export type MessageKey = keyof typeof messages.zh;

export function resolveLanguage(preference: string): ResolvedLanguage {
  if (preference === "zh" || preference === "en") {
    return preference;
  }
  return navigator.language.toLowerCase().startsWith("zh") ? "zh" : "en";
}

export function t(language: ResolvedLanguage, key: MessageKey): string {
  return messages[language][key];
}

export function tCount(
  language: ResolvedLanguage,
  current: number,
  total: number,
): string {
  if (total === 0) {
    return t(language, "findNone");
  }
  return t(language, "findCount")
    .replace("{current}", String(current))
    .replace("{total}", String(total));
}
