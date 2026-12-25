export type ThemePreference = "system" | "light" | "dark";
export type LanguagePreference = "system" | "zh" | "en";
export type ViewMode = "preview" | "source";
export type ResolvedLanguage = "zh" | "en";
export type ResolvedTheme = "light" | "dark";

export interface MarkdownFile {
  path: string;
  content: string;
  encoding: string;
}

export interface ResolvedLink {
  path: string;
  hash: string | null;
  exists: boolean;
  isMarkdown: boolean;
}

export interface PlantumlDeps {
  java: boolean;
  graphviz: boolean;
  jar: boolean;
  javaPath: string | null;
  dotPath: string | null;
  jarPath: string | null;
}

export interface WindowState {
  width: number;
  height: number;
  x?: number | null;
  y?: number | null;
}

export interface Settings {
  lastFile: string | null;
  theme: ThemePreference;
  language: LanguagePreference;
  zoom: number;
  outlineCollapsed: boolean;
  viewMode: ViewMode;
  recentFiles: string[];
  window: WindowState | null;
}

export interface HistoryEntry {
  path: string;
  hash: string | null;
  scrollTop: number;
}

export interface OutlineItem {
  id: string;
  level: number;
  text: string;
}
