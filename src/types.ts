export type ThemePreference = "system" | "light" | "dark";
export type LanguagePreference = "system" | "zh" | "en";
export type ViewMode = "preview" | "source";
export type SidebarMode = "outline" | "files";
export type ResolvedLanguage = "zh" | "en";
export type ResolvedTheme = "light" | "dark";
export type ReadingWidth = "narrow" | "standard" | "wide";
export type OpenTarget = "current" | "new";
export type ToastKind = "info" | "success" | "error";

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

export interface SiblingFile {
  path: string;
  name: string;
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
  maximized?: boolean;
}

export interface Settings {
  lastFile: string | null;
  theme: ThemePreference;
  language: LanguagePreference;
  fontScale: number;
  outlineCollapsed: boolean;
  outlineWidth: number;
  sidebarMode: SidebarMode;
  invertFigures: boolean;
  viewMode: ViewMode;
  recentFiles: string[];
  openTabs: string[];
  window: WindowState | null;
  readingWidth: ReadingWidth;
  findCaseSensitive: boolean;
  findWholeWord: boolean;
  figureFit: boolean;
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
  line: number;
}

export interface TabEntry {
  path: string;
  title: string;
}

export interface LightboxPayload {
  title: string;
  kind: "svg" | "image";
  svg?: string;
  src?: string;
  source?: string;
  initialScale?: "fit" | "actual";
}

export interface FindOptions {
  caseSensitive: boolean;
  wholeWord: boolean;
}

export interface FindMark {
  ratio: number;
  current: boolean;
}

export interface ToastAction {
  label: string;
  onClick: () => void;
}

export interface ToastItem {
  id: string;
  key: string;
  kind: ToastKind;
  message: string;
  count: number;
  actions?: ToastAction[];
}

export interface OpenPathOptions {
  hash?: string | null;
  pushHistory?: boolean;
  restoreScroll?: number;
  target?: OpenTarget;
}
