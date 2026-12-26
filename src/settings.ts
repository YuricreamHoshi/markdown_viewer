import type { ReadingWidth, Settings } from "./types";

export const DEFAULT_SETTINGS: Settings = {
  lastFile: null,
  theme: "system",
  language: "system",
  fontScale: 1,
  outlineCollapsed: false,
  outlineWidth: 248,
  sidebarMode: "outline",
  invertFigures: false,
  viewMode: "preview",
  recentFiles: [],
  openTabs: [],
  window: null,
  readingWidth: "standard",
  findCaseSensitive: false,
  findWholeWord: false,
  figureFit: true,
};

export const READING_WIDTH_PX: Record<ReadingWidth, number> = {
  narrow: 680,
  standard: 820,
  wide: 1040,
};

export function clampFontScale(value: number) {
  return Math.min(1.6, Math.max(0.7, Number(value.toFixed(2))));
}

export function migrateSettings(loaded: Partial<Settings> & { zoom?: number }): Settings {
  const fontScale = clampFontScale(loaded.fontScale ?? loaded.zoom ?? DEFAULT_SETTINGS.fontScale);
  const readingWidth =
    loaded.readingWidth === "narrow" || loaded.readingWidth === "wide" || loaded.readingWidth === "standard"
      ? loaded.readingWidth
      : DEFAULT_SETTINGS.readingWidth;
  return {
    ...DEFAULT_SETTINGS,
    ...loaded,
    fontScale,
    readingWidth,
    findCaseSensitive: Boolean(loaded.findCaseSensitive),
    findWholeWord: Boolean(loaded.findWholeWord),
    figureFit: loaded.figureFit !== false,
  };
}
