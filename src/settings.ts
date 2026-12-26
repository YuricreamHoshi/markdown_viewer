import { emptySession, migrateSession, toSessionTab } from "./session";
import type { LineSpacing, ReadingWidth, Settings } from "./types";

export const DEFAULT_SETTINGS: Settings = {
  lastFile: null,
  theme: "system",
  language: "system",
  fontScale: 1,
  outlineCollapsed: false,
  filesCollapsed: false,
  outlineWidth: 220,
  filesWidth: 240,
  sidebarMode: "outline",
  invertFigures: false,
  viewMode: "preview",
  recentFiles: [],
  openTabs: [],
  window: null,
  readingWidth: "standard",
  lineSpacing: "standard",
  findCaseSensitive: false,
  findWholeWord: false,
  figureFit: true,
  codeWrap: false,
  session: emptySession(),
};

export const READING_WIDTH_PX: Record<ReadingWidth, number> = {
  narrow: 680,
  standard: 820,
  wide: 1040,
};

export const LINE_SPACING: Record<LineSpacing, number> = {
  compact: 1.55,
  standard: 1.76,
  relaxed: 1.95,
};

export function clampFontScale(value: number) {
  if (!Number.isFinite(value)) return DEFAULT_SETTINGS.fontScale;
  return Math.min(1.6, Math.max(0.7, Number(value.toFixed(2))));
}

export function migrateSettings(loaded: Partial<Settings> & { zoom?: number }): Settings {
  const fontScale = clampFontScale(loaded.fontScale ?? loaded.zoom ?? DEFAULT_SETTINGS.fontScale);
  const readingWidth =
    loaded.readingWidth === "narrow" || loaded.readingWidth === "wide" || loaded.readingWidth === "standard"
      ? loaded.readingWidth
      : DEFAULT_SETTINGS.readingWidth;
  const lineSpacing =
    loaded.lineSpacing === "compact" || loaded.lineSpacing === "relaxed" || loaded.lineSpacing === "standard"
      ? loaded.lineSpacing
      : DEFAULT_SETTINGS.lineSpacing;
  const migrated = migrateSession(loaded);
  return {
    ...DEFAULT_SETTINGS,
    ...loaded,
    fontScale,
    theme: loaded.theme === "light" || loaded.theme === "dark" ? loaded.theme : "system",
    language: loaded.language === "zh" || loaded.language === "en" ? loaded.language : "system",
    sidebarMode: loaded.sidebarMode === "files" ? "files" : "outline",
    viewMode: loaded.viewMode === "source" ? "source" : "preview",
    filesWidth: paneWidth(loaded.filesWidth, DEFAULT_SETTINGS.filesWidth),
    outlineWidth: paneWidth(loaded.outlineWidth, DEFAULT_SETTINGS.outlineWidth),
    readingWidth,
    lineSpacing,
    filesCollapsed: Boolean(loaded.filesCollapsed),
    findCaseSensitive: Boolean(loaded.findCaseSensitive),
    findWholeWord: Boolean(loaded.findWholeWord),
    figureFit: loaded.figureFit !== false,
    codeWrap: Boolean(loaded.codeWrap),
    session: {
      version: emptySession().version,
      tabs: migrated.tabs.map(toSessionTab),
      activeTabId: migrated.activeTabId,
      activationOrder: migrated.activationOrder,
      closedTabs: migrated.closedTabs.map(toSessionTab),
    },
  };
}

function paneWidth(value: number | undefined, fallback: number) {
  return value !== undefined && Number.isFinite(value) ? Math.max(180, Math.min(420, value)) : fallback;
}
