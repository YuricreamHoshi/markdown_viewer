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
    recent: "最近文件",
    theme: "主题",
    themeSystem: "跟随系统",
    themeLight: "浅色",
    themeDark: "深色",
    language: "语言",
    languageSystem: "跟随系统",
    languageZh: "简体中文",
    languageEn: "English",
    find: "查找",
    findPlaceholder: "在文档中查找",
    findNext: "下一个",
    findPrev: "上一个",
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
    zoomReset: "重置缩放",
    appName: "Markdown Viewer",
  },
  en: {
    open: "Open",
    back: "Back",
    forward: "Forward",
    refresh: "Refresh",
    preview: "Preview",
    source: "Source",
    outline: "Outline",
    recent: "Recent",
    theme: "Theme",
    themeSystem: "System",
    themeLight: "Light",
    themeDark: "Dark",
    language: "Language",
    languageSystem: "System",
    languageZh: "简体中文",
    languageEn: "English",
    find: "Find",
    findPlaceholder: "Find in document",
    findNext: "Next",
    findPrev: "Previous",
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
    zoomReset: "Reset zoom",
    appName: "Markdown Viewer",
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
