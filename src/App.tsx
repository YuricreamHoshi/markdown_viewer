import { useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState } from "react";
import { listen } from "@tauri-apps/api/event";
import { getCurrentWebview } from "@tauri-apps/api/webview";
import { LogicalPosition, LogicalSize } from "@tauri-apps/api/dpi";
import { getCurrentWindow } from "@tauri-apps/api/window";
import { open } from "@tauri-apps/plugin-dialog";
import { revealItemInDir } from "@tauri-apps/plugin-opener";
import DOMPurify from "dompurify";
import {
  getStartupFile,
  listMarkdownSiblings,
  loadSettings,
  openExternal,
  pathsExist,
  readMarkdown,
  resolveLink,
  saveSettings,
  unwatchMarkdown,
  watchMarkdown,
} from "./api";
import { enhanceCodeBlocks, rawCode, setCodeFold, setCodeWrap } from "./codeblocks";
import { ContextMenu, type ContextMenuItem } from "./components/ContextMenu";
import { FindBar } from "./components/FindBar";
import { Icon } from "./components/Icons";
import { Lightbox } from "./components/Lightbox";
import { Palette, type PaletteItem } from "./components/Palette";
import { ShortcutsDialog } from "./components/ShortcutsDialog";
import { SourceView, type SourceViewHandle } from "./components/SourceView";
import { StatusBar } from "./components/StatusBar";
import { ToastHost } from "./components/ToastHost";
import {
  loadPreviewImages,
  prepareMermaid,
  renderMermaidDiagrams,
  renderPlantumlDiagrams,
} from "./diagrams";
import { applyFigureFitMode, enhanceFigures } from "./figures";
import { applyFind, clearFindMarks, collectFindMarks } from "./find";
import { resolveLanguage, t, tFill } from "./i18n";
import { collectRelatedHrefs, renderMarkdown } from "./markdown";
import { dirName, fileName, isMarkdownName, samePath } from "./paths";
import {
  capturePreviewPosition,
  headingForLine,
  restorePreviewPosition,
} from "./position";
import {
  createNavigation,
  emptyPosition,
  visitHistory,
  createTab,
  migrateSession,
  pushHistory,
  saveHistoryPosition,
  selectStartupTab,
  toSessionTab,
  touchActivation,
} from "./session";
import {
  clampFontScale,
  DEFAULT_SETTINGS,
  LINE_SPACING,
  migrateSettings,
  sanitizeSettings,
  READING_WIDTH_PX,
} from "./settings";
import { isTypingTarget, shortcutHint } from "./shortcuts";
import { formatClock, formatReadingStats, readingStats } from "./stats";
import { enhanceTables, tableText } from "./tables";
import { createWindowCloser, createWindowSaver } from "./windowSession";
import type {
  FindMark,
  LanguagePreference,
  LightboxPayload,
  LineSpacing,
  OutlineItem,
  ReadingPosition,
  ReadingWidth,
  ResolvedTheme,
  Settings,
  SidebarMode,
  MarkdownFile,
  SiblingFile,
  TabEntry,
  ThemePreference,
  ToastAction,
  ToastItem,
  ToastKind,
  ViewMode,
} from "./types";
import "./App.css";
import githubCss from "highlight.js/styles/github.css?url";
import githubDarkCss from "highlight.js/styles/github-dark.css?url";

function systemTheme(): ResolvedTheme {
  return window.matchMedia("(prefers-color-scheme: dark)").matches ? "dark" : "light";
}

function flashHeading(node: HTMLElement | null) {
  if (!node) {
    return;
  }
  node.classList.remove("flash");
  void node.offsetWidth;
  node.classList.add("flash");
  window.setTimeout(() => node.classList.remove("flash"), 1200);
}

function clampPaneWidth(value: number) {
  return Math.min(420, Math.max(180, Math.round(value)));
}

function appWindow() {
  try {
    if (!("__TAURI_INTERNALS__" in window)) {
      return null;
    }
    return getCurrentWindow();
  } catch {
    return null;
  }
}

function nextTheme(theme: ThemePreference): ThemePreference {
  if (theme === "light") {
    return "dark";
  }
  if (theme === "dark") {
    return "system";
  }
  return "light";
}

function highlightName(name: string, query: string) {
  if (!query) {
    return name;
  }
  const index = name.toLowerCase().indexOf(query.toLowerCase());
  if (index < 0) {
    return name;
  }
  return (
    <>
      {name.slice(0, index)}
      <strong>{name.slice(index, index + query.length)}</strong>
      {name.slice(index + query.length)}
    </>
  );
}

export default function App() {
  const previewRef = useRef<HTMLDivElement | null>(null);
  const sourceRef = useRef<SourceViewHandle | null>(null);
  const outlineRef = useRef<HTMLElement | null>(null);
  const pendingViewRef = useRef<{
    hash?: string | null;
    position?: ReadingPosition;
    sourceReady?: boolean;
  } | null>(null);
  const enhanceGenerationRef = useRef(0);
  const navigation = useRef(createNavigation()).current;
  const documentEpochRef = useRef(0);
  const reloadTimerRef = useRef<number | null>(null);
  const loadingTabRef = useRef<string | null>(null);
  const displayedTabRef = useRef<string | null>(null);
  const writeQueue = useRef(Promise.resolve(true));
  const nativeQueue = useRef(Promise.resolve());
  const initialRestore = useRef(Promise.resolve());
  const retryRestore = useRef<() => Promise<void>>(async () => {});
  const closingRef = useRef(false);
  const resizeTimerRef = useRef<number | null>(null);
  const lastPositionRef = useRef<ReadingPosition | null>(null);
  const userScrolledRef = useRef(false);
  const outlineLockRef = useRef(false);
  const sessionReadyRef = useRef(false);
  const saveTimerRef = useRef<number | null>(null);
  const [settings, setSettings] = useState<Settings>(DEFAULT_SETTINGS);
  const [ready, setReady] = useState(false);
  const [tabs, setTabs] = useState<TabEntry[]>([]);
  const [activeTabId, setActiveTabId] = useState<string | null>(null);
  const activationOrderRef = useRef<string[]>([]);
  const closedTabsRef = useRef<TabEntry[]>([]);
  const [path, setPath] = useState<string | null>(null);
  const [content, setContent] = useState("");
  const [encoding, setEncoding] = useState("UTF-8");
  const [html, setHtml] = useState("");
  const [outline, setOutline] = useState<OutlineItem[]>([]);
  const [loadError, setLoadError] = useState<string | null>(null);
  const [dragging, setDragging] = useState(false);
  const [findOpen, setFindOpen] = useState(false);
  const [findQuery, setFindQuery] = useState("");
  const [findIndex, setFindIndex] = useState(0);
  const [findStats, setFindStats] = useState({ current: 0, total: 0 });
  const [findMarks, setFindMarks] = useState<FindMark[]>([]);
  const [siblings, setSiblings] = useState<SiblingFile[]>([]);
  const [activeOutlineId, setOutlineSelection] = useState<string | null>(null);
  const activeOutlineIdRef = useRef<string | null>(null);
  const setActiveOutlineId = useCallback((id: string | null) => {
    activeOutlineIdRef.current = id;
    setOutlineSelection(id);
  }, []);
  const [collapsedIds, setCollapsedIds] = useState<Set<string>>(new Set());
  const [menu, setMenu] = useState<"recent" | "settings" | "type" | null>(null);
  const [lightbox, setLightbox] = useState<LightboxPayload | null>(null);
  const [toasts, setToasts] = useState<ToastItem[]>([]);
  const [progress, setProgress] = useState(0);
  const [reloadLabel, setReloadLabel] = useState<string | null>(null);
  const [reloadFresh, setReloadFresh] = useState(false);
  const [fileFilter, setFileFilter] = useState("");
  const [palette, setPalette] = useState<"files" | "headings" | null>(null);
  const [shortcutsOpen, setShortcutsOpen] = useState(false);
  const [recentExists, setRecentExists] = useState<Record<string, boolean>>({});
  const [contextMenu, setContextMenu] = useState<{ x: number; y: number; items: ContextMenuItem[] } | null>(
    null,
  );
  const [themeTick, setThemeTick] = useState(0);
  const [narrow, setNarrow] = useState(window.innerWidth < 980);
  const [narrowSidebarOpen, setNarrowSidebarOpen] = useState(true);
  const settingsRef = useRef(settings);
  const tabsRef = useRef(tabs);
  const activeTabIdRef = useRef(activeTabId);
  const pathRef = useRef(path);
  const reloadingRef = useRef(0);
  const outlineRefState = useRef(outline);
  const findQueryRef = useRef(findQuery);
  const findIndexRef = useRef(findIndex);
  const findOpenRef = useRef(findOpen);
  const viewModeRef = useRef<ViewMode>("preview");

  const language = resolveLanguage(settings.language);
  const theme: ResolvedTheme = settings.theme === "system" ? systemTheme() : settings.theme;
  const activeTab = tabs.find((tab) => tab.id === activeTabId) ?? null;
  const viewMode = activeTab?.viewMode ?? "preview";
  viewModeRef.current = viewMode;
  void themeTick;

  useEffect(() => {
    settingsRef.current = settings;
  }, [settings]);
  useEffect(() => {
    pathRef.current = path;
  }, [path]);

  useEffect(() => {
    outlineRefState.current = outline;
  }, [outline]);
  useEffect(() => {
    findQueryRef.current = findQuery;
  }, [findQuery]);
  useEffect(() => {
    findIndexRef.current = findIndex;
  }, [findIndex]);
  useEffect(() => {
    findOpenRef.current = findOpen;
  }, [findOpen]);

  const dismissToast = useCallback((id: string) => {
    setToasts((prev) => prev.filter((toast) => toast.id !== id));
  }, []);

  const pushToast = useCallback(
    (kind: ToastKind, message: string, actions?: ToastAction[], key?: string) => {
      const toastKey = key ?? `${kind}:${message}`;
      setToasts((prev) => {
        const existing = prev.find((toast) => toast.key === toastKey);
        if (existing) {
          return prev.map((toast) =>
            toast.id === existing.id
              ? { ...toast, count: toast.count + 1, actions: actions ?? toast.actions }
              : toast,
          );
        }
        const next = [
          ...prev,
          {
            id: `${Date.now()}-${Math.random().toString(16).slice(2)}`,
            key: toastKey,
            kind,
            message,
            count: 1,
            actions,
          },
        ];
        return next.length > 3 ? next.slice(next.length - 3) : next;
      });
      if (kind !== "error") {
        window.setTimeout(() => {
          setToasts((prev) => prev.filter((toast) => toast.key !== toastKey));
        }, 4000);
      }
    },
    [],
  );

  const snapshotSession = useCallback(
    (nextTabs = tabsRef.current, nextActive = activeTabIdRef.current) => ({
      ...settingsRef.current,
      lastFile: nextTabs.find((tab) => tab.id === nextActive)?.path ?? null,
      viewMode: nextTabs.find((tab) => tab.id === nextActive)?.viewMode ?? settingsRef.current.viewMode,
      openTabs: nextTabs.map((tab) => tab.path),
      session: {
        version: 2,
        tabs: nextTabs.map(toSessionTab),
        activeTabId: nextActive,
        activationOrder: activationOrderRef.current,
        closedTabs: closedTabsRef.current.map(toSessionTab),
      },
    }),
    [],
  );

  const persist = useCallback(
    function save(next: Settings, exiting = false): Promise<boolean> {
      if (!sessionReadyRef.current || (closingRef.current && !exiting)) return Promise.resolve(false);
      const snapshot = sanitizeSettings(next);
      setSettings(snapshot);
      settingsRef.current = snapshot;
      // Window events, preferences and reading progress share one settings file.
      writeQueue.current = writeQueue.current.then(async () => {
        try {
          await saveSettings(snapshot);
          setToasts((prev) => prev.some((toast) => toast.key === "save-failed")
            ? prev.filter((toast) => toast.key !== "save-failed") : prev);
          return true;
        } catch (error) {
          console.error("save_settings failed", error);
          if (!closingRef.current) {
            const locale = resolveLanguage(snapshot.language);
            pushToast("error", t(locale, "saveFailed"), [
              { label: t(locale, "retrySave"), onClick: () => void save(snapshotSession()) },
            ], "save-failed");
          }
          return false;
        }
      });
      return writeQueue.current;
    },
    [pushToast, snapshotSession],
  );

  const persistSession = useCallback(async () => {
    return persist(snapshotSession());
  }, [persist, snapshotSession]);

  const scheduleSave = useCallback(() => {
    if (!sessionReadyRef.current) {
      return;
    }
    if (closingRef.current) return;
    if (saveTimerRef.current) {
      window.clearTimeout(saveTimerRef.current);
    }
    saveTimerRef.current = window.setTimeout(() => {
      void persistSession();
    }, 400);
  }, [persistSession]);

  const updateTitle = useCallback(async (filePath: string | null) => {
    const title = filePath ? `${fileName(filePath)} - Markdown Viewer` : "Markdown Viewer";
    await appWindow()?.setTitle(title);
  }, []);

  const prepareDocument = useCallback((source: string) => {
    const rendered = renderMarkdown(source);
    const sanitized = DOMPurify.sanitize(rendered.html, {
        ADD_ATTR: [
          "id",
          "checked",
          "disabled",
          "hidden",
          "data-diagram-type",
          "data-copy",
          "data-wrap",
          "data-fold",
          "data-copy-table",
          "data-source-line",
          "data-source-end",
          "data-retry-diagram",
        ],
      });
    return { html: sanitized, outline: rendered.outline };
  }, []);

  const refreshSiblings = useCallback(async (filePath: string, current: () => boolean) => {
    const files = await listMarkdownSiblings(filePath).catch(() => []);
    if (current()) setSiblings(files);
  }, []);

  const recentRequestRef = useRef(0);
  const refreshRecentExists = useCallback(async (files: string[]) => {
    const request = ++recentRequestRef.current;
    if (files.length === 0) {
      setRecentExists({});
      return;
    }
    try {
      const flags = await pathsExist(files);
      const next: Record<string, boolean> = {};
      files.forEach((file, index) => {
        next[file] = flags[index] ?? false;
      });
      if (request === recentRequestRef.current) setRecentExists(next);
    } catch {
      if (request === recentRequestRef.current) setRecentExists({});
    }
  }, []);

  const capturePosition = useCallback((): ReadingPosition => {
    const mode = viewModeRef.current;
    const current = tabsRef.current.find((tab) => tab.id === activeTabIdRef.current);
    const fallback = current?.position ?? emptyPosition(mode);
    if (!current || current.id !== displayedTabRef.current || current.loadError) return fallback;
    if (mode === "source") {
      const view = sourceRef.current;
      if (!view || (pendingViewRef.current && !pendingViewRef.current.sourceReady)) return fallback;
      const line = view.getTopLine();
      return {
        mode,
        headingId: headingForLine(outlineRefState.current, line)?.id ?? null,
        sourceLine: line,
        blockKey: view.getLineKey(line),
        blockOffset: view.getLineOffset(),
        scrollTop: view.getScrollTop(),
      };
    }
    const root = previewRef.current;
    if (!root) return fallback;
    const position = capturePreviewPosition(root, mode, null);
    position.headingId = headingForLine(outlineRefState.current, position.sourceLine)?.id ?? null;
    return position;
  }, []);

  const rememberActivePosition = useCallback(() => {
    const id = activeTabIdRef.current;
    if (!id || displayedTabRef.current !== id) return;
    // During CodeMirror's first layout the scroller is still at line 1.
    // Closing now must keep the tab's last committed line and offset.
    if (viewModeRef.current === "source" && pendingViewRef.current && !pendingViewRef.current.sourceReady) return;
    const position = capturePosition();
    lastPositionRef.current = position;
    // The selected section can differ from the top paragraph near the end of a page.
    const visibleHeading = activeOutlineIdRef.current ?? position.headingId;
    const heading = outlineRefState.current.find((item) => item.id === visibleHeading)?.text ?? null;
    const current = tabsRef.current.find((tab) => tab.id === id);
    if (!current || current.loadError) return;
    const saved = saveHistoryPosition({ ...current, position, heading });
    tabsRef.current = tabsRef.current.map((tab) => tab.id === id ? saved : tab);
    if (current.heading !== heading) setTabs(tabsRef.current);
    scheduleSave();
  }, [capturePosition, scheduleSave]);

  const restorePendingView = useCallback(() => {
    const pending = pendingViewRef.current;
    if (!pending || userScrolledRef.current || !displayedTabRef.current) {
      return;
    }
    if (viewModeRef.current === "source") {
      const position = pending.position ?? emptyPosition("source");
      const headingLine = outlineRefState.current.find((item) => item.id === position.headingId)?.line;
      pending.sourceReady = false;
      sourceRef.current?.restoreLine(position, headingLine,
        () => pendingViewRef.current === pending && !userScrolledRef.current,
        () => { pending.sourceReady = true; });
      return;
    }
    const root = previewRef.current;
    if (!root) {
      return;
    }
    if (pending.hash) {
      restorePreviewPosition(root, pending.position ?? capturePreviewPosition(root, "preview", null), pending.hash);
      const heading = root.querySelector(`#${cssEscape(pending.hash)}`) as HTMLElement | null;
      flashHeading(heading);
      pending.hash = null;
      pending.position = capturePreviewPosition(root, "preview", heading?.id ?? null);
      return;
    }
    if (pending.position) {
      restorePreviewPosition(root, pending.position);
    }
  }, []);

  const replaceTabs = useCallback((next: TabEntry[]) => {
    tabsRef.current = next;
    setTabs(next);
  }, []);

  const selectTab = useCallback((id: string | null, restore = false) => {
    activeTabIdRef.current = id;
    setActiveTabId(id);
    if (!restore && id) {
      activationOrderRef.current = touchActivation(activationOrderRef.current, id);
    }
    scheduleSave();
  }, [scheduleSave]);

  // Tauri owns a single watcher and window title. Complete native changes in
  // order so an already dispatched watch cannot replace the next document's.
  const updateNative = useCallback((file: MarkdownFile | null, title: string | null) => {
    const id = activeTabIdRef.current;
    const epoch = documentEpochRef.current;
    const current = () => activeTabIdRef.current === id && epoch === documentEpochRef.current;
    nativeQueue.current = nativeQueue.current.then(async () => {
      if (!current()) return;
      await updateTitle(title).catch(() => undefined);
      if (!current()) return;
      if (!file) {
        await unwatchMarkdown();
        return;
      }
      try {
        await watchMarkdown(file.path, collectRelatedHrefs(file.content));
      } catch {
        await unwatchMarkdown();
        if (current()) pushToast("error", t(language, "watchFailed"));
      }
    });
  }, [language, pushToast, updateTitle]);

  const clearDocument = useCallback((filePath: string | null, error: string | null = null) => {
    displayedTabRef.current = null;
    documentEpochRef.current++;
    if (reloadTimerRef.current) clearTimeout(reloadTimerRef.current);
    enhanceGenerationRef.current++;
    pendingViewRef.current = null;
    lastPositionRef.current = null;
    pathRef.current = filePath;
    setPath(filePath);
    setContent("");
    setHtml("");
    setOutline([]);
    setActiveOutlineId(null);
    setSiblings([]);
    setLoadError(error);
    setReloadLabel(null);
    setProgress(0);
    setLightbox(null);
    if (!filePath) {
      updateNative(null, filePath);
    } else if (error) {
      // Keep watching the missing file so a recreate can clear the error page.
      updateNative({ path: filePath, content: "", encoding: "utf-8" }, filePath);
    }
  }, [setActiveOutlineId, updateNative]);

  const showDocument = useCallback((
    tab: TabEntry,
    file: MarkdownFile,
    rendered: ReturnType<typeof prepareDocument>,
    hash?: string | null,
  ) => {
    loadingTabRef.current = null;
    const heading = rendered.outline.find((item) => item.id === hash);
    const position = hash
      ? { ...emptyPosition(tab.viewMode), headingId: hash, sourceLine: heading?.line ?? 1 }
      : tab.position;
    const loaded = saveHistoryPosition({
      ...tab, position, path: file.path, title: fileName(file.path), loadError: null,
      heading: rendered.outline.find((item) => item.id === position.headingId)?.text ?? tab.heading,
    });
    const existing = tabsRef.current.some((item) => item.id === tab.id);
    replaceTabs(existing
      ? tabsRef.current.map((item) => item.id === tab.id ? loaded : item)
      : [...tabsRef.current, loaded]);
    enhanceGenerationRef.current++;
    displayedTabRef.current = null;
    outlineLockRef.current = false;
    userScrolledRef.current = false;
    pendingViewRef.current = { hash, position };
    lastPositionRef.current = position;
    const previousPath = pathRef.current;
    pathRef.current = file.path;
    setPath(file.path);
    setContent(file.content);
    setEncoding(file.encoding.toUpperCase());
    setLoadError(null);
    setReloadLabel(null);
    setHtml(rendered.html);
    setOutline(rendered.outline);
    setActiveOutlineId(null);
    setLightbox(null);
    if (!previousPath || !samePath(dirName(previousPath), dirName(file.path))) {
      setSiblings([]);
    }
    if (reloadTimerRef.current) clearTimeout(reloadTimerRef.current);
    const current = ++documentEpochRef.current;
    void refreshSiblings(file.path, () => current === documentEpochRef.current && tab.id === activeTabIdRef.current);
    updateNative(file, file.path);
    setToasts((prev) => prev.filter((toast) => toast.key !== "reload-failed"));
    scheduleSave();
  }, [refreshSiblings, replaceTabs, scheduleSave, setActiveOutlineId, updateNative]);

  const activateTab = useCallback(async (tabId: string, options?: { restore?: boolean }) => {
    const tab = tabsRef.current.find((item) => item.id === tabId);
    if (!tab) return;
    const current = navigation.begin();
    if (displayedTabRef.current === tabId) {
      if (!options?.restore) selectTab(tabId);
      return;
    }
    rememberActivePosition();
    selectTab(tabId, options?.restore);
    loadingTabRef.current = tabId;
    clearDocument(tab.path);
    try {
      const file = await readMarkdown(tab.path);
      if (!current() || activeTabIdRef.current !== tabId) return;
      loadingTabRef.current = null;
      const latest = tabsRef.current.find((item) => item.id === tabId);
      if (latest) showDocument(latest, file, prepareDocument(file.content));
    } catch (error) {
      if (!current() || activeTabIdRef.current !== tabId) return;
      const message = typeof error === "string" ? error : t(resolveLanguage(settingsRef.current.language), "openFailed");
      loadingTabRef.current = null;
      clearDocument(tab.path, message);
      replaceTabs(tabsRef.current.map((item) => item.id === tab.id ? { ...item, loadError: message } : item));
    }
  }, [clearDocument, language, navigation, prepareDocument, rememberActivePosition, replaceTabs, selectTab, showDocument]);

  const openDocument = useCallback(async (
    nextPath: string,
    options?: { target?: "current" | "new"; hash?: string | null; historyIndex?: number },
  ) => {
    const current = navigation.begin();
    const id = activeTabIdRef.current;
    try {
      const file = await readMarkdown(nextPath);
      if (!current() || id !== activeTabIdRef.current) return;
      const rendered = prepareDocument(file.content);
      rememberActivePosition();
      const active = tabsRef.current.find((tab) => tab.id === id);
      const hash = options?.hash ?? null;
      let next: TabEntry;
      if (!active || options?.target === "new") {
        next = createTab(file.path);
      } else if (options?.historyIndex != null) {
        next = visitHistory(active, options.historyIndex);
      } else {
        next = pushHistory(active, { path: file.path, hash, position: emptyPosition(active.viewMode) });
      }
      selectTab(next.id);
      showDocument(next, file, rendered, hash);
      const recentFiles = [file.path, ...settingsRef.current.recentFiles.filter((item) => !samePath(item, file.path))];
      void persist({ ...snapshotSession(), recentFiles: recentFiles.slice(0, 10) });
    } catch (error) {
      if (!current()) return;
      pushToast("error", typeof error === "string" ? error : t(language, "openFailed"));
      // A failed foreground open may have superseded a lazy tab restore.
      if (id && loadingTabRef.current === id) void activateTab(id, { restore: true });
    }
  }, [activateTab, language, navigation, persist, prepareDocument, pushToast, rememberActivePosition, selectTab, showDocument, snapshotSession]);

  useEffect(() => {
    let cancelled = false;
    const restore = async () => {
      try {
        const loaded = migrateSettings(await loadSettings());
        if (cancelled) {
          return;
        }
        setSettings(loaded);
        settingsRef.current = loaded;
        const win = appWindow();
        const state = loaded.window;
        if (win && state) {
          await win.setSize(new LogicalSize(state.width, state.height)).catch(() => undefined);
          if (state.x != null && state.y != null) {
            await win.setPosition(new LogicalPosition(state.x, state.y)).catch(() => undefined);
          }
          if (state.maximized) await win.maximize().catch(() => undefined);
        }
        const startup = await getStartupFile().catch(() => null);
        if (cancelled) return;
        const migrated = migrateSession(loaded);
        let selected = selectStartupTab(
          migrated.tabs, migrated.activationOrder, migrated.activeTabId, startup,
        );
        if (startup && !selected) {
          const tab = createTab(startup);
          migrated.tabs.push(tab);
          selected = tab.id;
        }
        setTabs(migrated.tabs);
        tabsRef.current = migrated.tabs;
        closedTabsRef.current = migrated.closedTabs;
        activationOrderRef.current = migrated.activationOrder;
        setReady(true);

        sessionReadyRef.current = true;
        setToasts((prev) => prev.filter((toast) => toast.key !== "restore-failed"));
        if (selected) {
          void activateTab(selected, { restore: true });
        } else {
          updateNative(null, null);
          void refreshRecentExists(loaded.recentFiles);
        }
      } catch {
        if (!cancelled) {
          setReady(true);
          pushToast("error", t(language, "restoreFailed"), [
            { label: t(language, "retryLoad"), onClick: () => void retryRestore.current() },
          ], "restore-failed");
        }
      }
    };
    retryRestore.current = () => {
      if (sessionReadyRef.current || closingRef.current) return initialRestore.current;
      initialRestore.current = initialRestore.current.then(() => {
        if (!sessionReadyRef.current && !cancelled) return restore();
      });
      return initialRestore.current;
    };
    initialRestore.current = restore();
    return () => {
      cancelled = true;
      navigation.begin();
    };
    // Initial restore only.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  useEffect(() => {
    document.documentElement.dataset.theme = theme;
    document.documentElement.lang = language === "zh" ? "zh-CN" : "en";
    document.documentElement.style.setProperty("--font-scale", String(settings.fontScale));
    document.documentElement.style.setProperty("--prose", `${READING_WIDTH_PX[settings.readingWidth]}px`);
    document.documentElement.style.setProperty("--line-height", String(LINE_SPACING[settings.lineSpacing]));
    let link = document.getElementById("hljs-theme") as HTMLLinkElement | null;
    if (!link) {
      link = document.createElement("link");
      link.id = "hljs-theme";
      link.rel = "stylesheet";
      document.head.appendChild(link);
    }
    link.href = theme === "dark" ? githubDarkCss : githubCss;
    void prepareMermaid(theme);
    void appWindow()
      ?.setTheme(settings.theme === "system" ? null : theme)
      .catch(() => undefined);
  }, [theme, language, settings.theme, settings.fontScale, settings.readingWidth, settings.lineSpacing]);

  useEffect(() => {
    const media = window.matchMedia("(prefers-color-scheme: dark)");
    const onChange = () => setThemeTick((value) => value + 1);
    media.addEventListener("change", onChange);
    const onResize = () => setNarrow(window.innerWidth < 980);
    window.addEventListener("resize", onResize);
    return () => {
      media.removeEventListener("change", onChange);
      window.removeEventListener("resize", onResize);
    };
  }, []);

  const updateFindMarks = useCallback(() => {
    if (!findOpenRef.current) {
      setFindMarks([]);
      return;
    }
    if (viewModeRef.current === "source") {
      setFindMarks(sourceRef.current?.collectFindMarks() ?? []);
      return;
    }
    const root = previewRef.current;
    setFindMarks(root ? collectFindMarks(root) : []);
  }, []);

  const runFind = useCallback(
    (direction: 1 | -1 | 0 = 0) => {
      if (findQueryRef.current) {
        userScrolledRef.current = true;
        pendingViewRef.current = null;
        outlineLockRef.current = false;
      }
      const nextIndex = direction === 0 ? findIndexRef.current : findIndexRef.current + direction;
      if (viewModeRef.current === "source") {
        const result =
          sourceRef.current?.applyFind(findQueryRef.current, nextIndex, {
            caseSensitive: settingsRef.current.findCaseSensitive,
            wholeWord: settingsRef.current.findWholeWord,
          }) ?? { total: 0, current: 0 };
        setFindIndex(result.total === 0 ? 0 : result.current - 1);
        setFindStats({ current: result.current, total: result.total });
        updateFindMarks();
        return;
      }
      const root = previewRef.current;
      if (!root) {
        return;
      }
      const result = applyFind(root, findQueryRef.current, nextIndex, {
        caseSensitive: settingsRef.current.findCaseSensitive,
        wholeWord: settingsRef.current.findWholeWord,
      });
      setFindIndex(result.total === 0 ? 0 : result.current - 1);
      setFindStats({ current: result.current, total: result.total });
      updateFindMarks();
    },
    [updateFindMarks],
  );

  const closeFind = useCallback(() => {
    setFindOpen(false);
    const root = previewRef.current;
    if (root) {
      clearFindMarks(root);
    }
    sourceRef.current?.clearFind();
    setFindStats({ current: 0, total: 0 });
    setFindMarks([]);
  }, []);

  const openFind = useCallback(() => {
    const selected =
      viewModeRef.current === "source"
        ? sourceRef.current?.getSelectedText() ?? ""
        : window.getSelection()?.toString() ?? "";
    if (selected.trim()) {
      setFindQuery(selected.trim());
      setFindIndex(0);
    }
    setFindOpen(true);
  }, []);

  useLayoutEffect(() => {
    if (!path || loadError || loadingTabRef.current || activeTabId !== activeTabIdRef.current) return;
    displayedTabRef.current = activeTabId;
    restorePendingView();
  }, [path, html, activeTabId, loadError, viewMode, restorePendingView]);

  useEffect(() => {
    if (!ready || !path || viewMode !== "preview" || !html) {
      return;
    }
    const root = previewRef.current;
    if (!root) {
      return;
    }
    const generation = enhanceGenerationRef.current + 1;
    enhanceGenerationRef.current = generation;
    const isCurrent = () => enhanceGenerationRef.current === generation && root === previewRef.current;
    restorePendingView();
    enhanceCodeBlocks(root, language, settingsRef.current.codeWrap);
    enhanceTables(root, language);

    let cancelled = false;
    (async () => {
      const imagesDone = loadPreviewImages(root, path, isCurrent);
      const mermaidDone = renderMermaidDiagrams(root, theme, language, isCurrent);
      const plantumlDone = renderPlantumlDiagrams(root, language, isCurrent);
      await mermaidDone;
      if (cancelled || !isCurrent()) {
        return;
      }
      restorePendingView();
      await Promise.all([imagesDone, plantumlDone]);
      if (cancelled || !isCurrent()) {
        return;
      }
      await enhanceFigures(root, path, language, isCurrent, setLightbox, {
        fit: settingsRef.current.figureFit,
        notify: (kind, message) => pushToast(kind, message),
      });
      if (cancelled || !isCurrent()) {
        return;
      }
      enhanceCodeBlocks(root, language, settingsRef.current.codeWrap);
      enhanceTables(root, language);
      restorePendingView();
      if (!userScrolledRef.current && findQueryRef.current && findOpenRef.current) {
        runFind(0);
      }
    })();
    return () => {
      cancelled = true;
      enhanceGenerationRef.current++;
    };
  }, [ready, html, path, viewMode, language, theme, runFind, pushToast, restorePendingView]);

  useEffect(() => {
    if (!path || loadError) return;
    if (userScrolledRef.current && lastPositionRef.current) {
      pendingViewRef.current = { position: lastPositionRef.current };
      userScrolledRef.current = false;
    }
    const frame = requestAnimationFrame(() => {
      restorePendingView();
      rememberActivePosition();
    });
    return () => cancelAnimationFrame(frame);
  }, [html, path, loadError, viewMode, settings.fontScale, settings.readingWidth, settings.lineSpacing,
      restorePendingView, rememberActivePosition]);

  const reloadCurrent = useCallback(async (manual: boolean) => {
    const id = activeTabIdRef.current;
    if (!id) return;
    if (!displayedTabRef.current) {
      await activateTab(id, { restore: true });
      return;
    }
    if (manual) navigation.begin();
    const request = ++reloadingRef.current;
    const epoch = documentEpochRef.current;
    const current = () => epoch === documentEpochRef.current && request === reloadingRef.current &&
      id === activeTabIdRef.current;
    const filePath = pathRef.current;
    if (!filePath) return;
    try {
      const file = await readMarkdown(filePath);
      if (!current()) return;
      const rendered = prepareDocument(file.content);
      rememberActivePosition();
      const tab = tabsRef.current.find((item) => item.id === id);
      if (!tab) return;
      showDocument(tab, file, rendered);
      setReloadLabel(tFill(language, "reloadedAt", { time: formatClock(new Date()) }));
      setReloadFresh(true);
      window.setTimeout(() => setReloadFresh(false), 3000);
    } catch (err) {
      if (current()) {
        pushToast("error", typeof err === "string" ? err : t(language, "openFailed"), undefined, "reload-failed");
      }
    }
  }, [activateTab, language, navigation, prepareDocument, pushToast, rememberActivePosition, showDocument]);

  useEffect(() => {
    if (!appWindow()) return;
    const unlistenPromise = listen<string>("markdown-changed", ({ payload }) => {
      const filePath = pathRef.current;
      const active = tabsRef.current.find((tab) => tab.id === activeTabIdRef.current);
      if (!filePath || (!displayedTabRef.current && !active?.loadError)) return;
      if (payload && isMarkdownName(payload) && !samePath(payload, filePath)) return;
      const epoch = documentEpochRef.current;
      if (reloadTimerRef.current) clearTimeout(reloadTimerRef.current);
      reloadTimerRef.current = window.setTimeout(() => {
        if (epoch === documentEpochRef.current) void reloadCurrent(false);
      }, 150);
    });
    return () => {
      if (reloadTimerRef.current) clearTimeout(reloadTimerRef.current);
      void unlistenPromise.then((unlisten) => unlisten());
    };
  }, [reloadCurrent]);

  useEffect(() => {
    if (!appWindow()) {
      return;
    }
    const unlistenPromise = getCurrentWebview().onDragDropEvent((event) => {
      if (event.payload.type === "enter" || event.payload.type === "over") {
        setDragging(true);
        return;
      }
      if (event.payload.type === "leave") {
        setDragging(false);
        return;
      }
      if (event.payload.type === "drop") {
        setDragging(false);
        const files = event.payload.paths;
        if (files.length !== 1 || !isMarkdownName(files[0])) {
          pushToast("info", t(language, files.length === 1 ? "unsupported" : "dropReject"));
          return;
        }
        void openDocument(files[0]);
      }
    });
    return () => {
      void unlistenPromise.then((unlisten) => unlisten());
    };
  }, [language, openDocument, pushToast]);

  const jumpToHeading = useCallback((item: OutlineItem, flash = true) => {
    userScrolledRef.current = true;
    pendingViewRef.current = null;
    outlineLockRef.current = true;
    setActiveOutlineId(item.id);
    if (viewModeRef.current === "source") {
      sourceRef.current?.scrollToLine(item.line);
      rememberActivePosition();
      return;
    }
    const node = previewRef.current?.querySelector(`#${cssEscape(item.id)}`) as HTMLElement | null;
    node?.scrollIntoView({ block: "start" });
    if (flash) {
      flashHeading(node);
    }
    rememberActivePosition();
  }, [rememberActivePosition, setActiveOutlineId]);

  const switchViewMode = (nextMode: ViewMode) => {
    const id = activeTabIdRef.current;
    if (!id || nextMode === viewModeRef.current || !displayedTabRef.current) return;
    const position = capturePosition();
    // Keep the origin mode for the first paint. Its offset is in that view's units.
    const converted = { ...position, mode: nextMode, blockOffset: 0, blockKey: null };
    replaceTabs(tabsRef.current.map((tab) => tab.id === id
      ? saveHistoryPosition({ ...tab, viewMode: nextMode, position: converted })
      : tab));
    displayedTabRef.current = null;
    pendingViewRef.current = { position };
    userScrolledRef.current = false;
    outlineLockRef.current = false;
    scheduleSave();
  };

  const persistWindow = useMemo(() => createWindowSaver(async () => {
    const win = appWindow();
    if (!win || !sessionReadyRef.current) return null;
    const [maximized, factor] = await Promise.all([win.isMaximized(), win.scaleFactor()]);
    if (maximized) {
      return { ...(settingsRef.current.window ?? { width: 1200, height: 800 }), maximized: true };
    }
    if (await win.isMinimized()) return null;
    const [size, position] = await Promise.all([win.innerSize(), win.outerPosition()]);
    return {
      width: size.width / factor, height: size.height / factor,
      x: position.x / factor, y: position.y / factor, maximized: false,
    };
  }, (bounds, exiting) => {
    if (exiting) rememberActivePosition();
    return persist({ ...snapshotSession(), window: bounds ?? settingsRef.current.window }, exiting);
  }), [persist, rememberActivePosition, snapshotSession]);

  const pickFile = async () => {
    const selected = await open({
      multiple: false,
      filters: [{ name: "Markdown", extensions: ["md", "markdown"] }],
    });
    if (typeof selected === "string") {
      await openDocument(selected);
    }
  };

  const refresh = () => reloadCurrent(true);

  const goHistory = async (delta: number) => {
    const tab = tabsRef.current.find((item) => item.id === activeTabIdRef.current);
    if (!tab) return;
    const index = tab.historyIndex + delta;
    const target = tab.history[index];
    if (target) await openDocument(target.path, { historyIndex: index });
  };

  const closeWhere = async (shouldClose: (tab: TabEntry, index: number) => boolean) => {
    rememberActivePosition();
    const closing = tabsRef.current.filter(shouldClose);
    if (!closing.length) return;
    const ids = new Set(closing.map((tab) => tab.id));
    const remaining = tabsRef.current.filter((tab) => !ids.has(tab.id));
    closedTabsRef.current = [...closing.reverse(), ...closedTabsRef.current].slice(0, 12);
    replaceTabs(remaining);
    const order = activationOrderRef.current.filter((id) => !ids.has(id));
    activationOrderRef.current = order;
    if (!remaining.some((tab) => tab.id === activeTabIdRef.current)) {
      const fallback = order[order.length - 1] ?? remaining[remaining.length - 1]?.id;
      if (fallback) {
        await activateTab(fallback);
        return;
      }
      navigation.begin();
      loadingTabRef.current = null;
      selectTab(null);
      clearDocument(null);
    }
    await persistSession();
  };

  const closeTab = (id: string) => closeWhere((tab) => tab.id === id);
  const closeOtherTabs = (id: string) => closeWhere((tab) => tab.id !== id);
  const closeTabsToRight = (id: string) => {
    const index = tabsRef.current.findIndex((tab) => tab.id === id);
    if (index >= 0) return closeWhere((_, i) => i > index);
  };

  const cycleTab = async (delta: number) => {
    if (tabsRef.current.length === 0 || !activeTabIdRef.current) {
      return;
    }
    const index = tabsRef.current.findIndex((tab) => tab.id === activeTabIdRef.current);
    const next = tabsRef.current[(index + delta + tabsRef.current.length) % tabsRef.current.length];
    if (next) {
      await activateTab(next.id);
    }
  };

  const reopenClosedTab = async () => {
    const next = closedTabsRef.current[0];
    if (!next) {
      return;
    }
    closedTabsRef.current = closedTabsRef.current.slice(1);
    replaceTabs([...tabsRef.current, next]);
    await activateTab(next.id);
  };

  const changeFontScale = (value: number) => {
    const position = capturePosition();
    pendingViewRef.current = { position };
    userScrolledRef.current = false;
    void persist({ ...snapshotSession(), fontScale: clampFontScale(value) });
    window.requestAnimationFrame(() => restorePendingView());
  };

  const openHref = async (href: string, target: "current" | "new") => {
    if (!path) {
      return;
    }
    const current = navigation.begin();
    try {
      if (href.startsWith("#")) {
        const hash = decodeURIComponent(href.slice(1));
        if (target === "new") {
          await openDocument(path, { target, hash });
          return;
        }
        const root = previewRef.current;
        const node = hash ? root?.querySelector<HTMLElement>("#" + CSS.escape(hash)) : root;
        if (!node || !root) return;
        rememberActivePosition();
        const tab = tabsRef.current.find((item) => item.id === activeTabIdRef.current);
        if (!tab) return;
        userScrolledRef.current = true;
        pendingViewRef.current = null;
        outlineLockRef.current = false;
        if (hash) {
          node.scrollIntoView({ block: "start" });
          flashHeading(node);
        } else {
          root.scrollTop = 0;
        }
        const next = pushHistory(tab, { path: tab.path, hash, position: capturePosition() });
        replaceTabs(tabsRef.current.map((item) => item.id === tab.id ? next : item));
        rememberActivePosition();
        return;
      }
      if (/^(https?:|mailto:)/i.test(href)) {
        await openExternal(href);
        return;
      }
      const resolved = await resolveLink(path, href);
      if (!current()) return;
      if (!resolved.exists) {
        pushToast("error", t(language, "missingFile"), [
          {
            label: t(language, "copyPath"),
            onClick: () => {
              void navigator.clipboard.writeText(resolved.path);
            },
          },
        ]);
        return;
      }
      if (resolved.isMarkdown) {
        await openDocument(resolved.path, {
          hash: resolved.hash,
          target,
        });
        return;
      }
      await openExternal(resolved.path);
    } catch (err) {
      if (current()) pushToast("error", typeof err === "string" ? err : t(language, "openFailed"));
    }
  };

  const onPreviewClick = async (event: React.MouseEvent<HTMLDivElement>) => {
    const target = event.target as HTMLElement;
    const copyButton = target.closest("[data-copy]") as HTMLButtonElement | null;
    if (copyButton) {
      event.preventDefault();
      const block = copyButton.closest(".code-block");
      try {
        await navigator.clipboard.writeText(block ? rawCode(block) : "");
        copyButton.textContent = t(language, "copiedShort");
        window.setTimeout(() => {
          copyButton.textContent = t(language, "copy");
        }, 1500);
      } catch {
        pushToast("error", t(language, "copyFailed"));
      }
      return;
    }
    const wrapButton = target.closest("[data-wrap]");
    if (wrapButton) {
      event.preventDefault();
      const next = !settingsRef.current.codeWrap;
      void persist({ ...snapshotSession(), codeWrap: next });
      if (previewRef.current) {
        setCodeWrap(previewRef.current, next);
      }
      return;
    }
    const foldButton = target.closest("[data-fold]") as HTMLButtonElement | null;
    if (foldButton) {
      event.preventDefault();
      const block = foldButton.closest(".code-block");
      if (block) {
        setCodeFold(block, !block.classList.contains("is-folded"));
      }
      return;
    }
    const retryDiagram = target.closest("[data-retry-diagram]");
    if (retryDiagram && path) {
      event.preventDefault();
      const node = retryDiagram.closest(".diagram") as HTMLElement | null;
      if (node && previewRef.current) {
        node.classList.remove("diagram-ready", "diagram-failed");
        node.classList.add("diagram-placeholder");
        const pending = document.createElement("div");
        pending.className = "diagram-pending";
        const source = node.querySelector(".diagram-source");
        if (!source) return;
        node.replaceChildren(pending, source);
        const root = previewRef.current;
        const generation = enhanceGenerationRef.current;
        const isCurrent = () => generation === enhanceGenerationRef.current && node.isConnected && root.contains(node);
        void (async () => {
          if (!previewRef.current || !path) {
            return;
          }
          if (node.dataset.diagramType === "plantuml") {
            await renderPlantumlDiagrams(root, language, isCurrent, node);
          } else {
            await renderMermaidDiagrams(root, theme, language, isCurrent, node);
          }
          if (!isCurrent()) return;
          await enhanceFigures(root, path, language, isCurrent, setLightbox, {
            fit: settingsRef.current.figureFit,
            notify: (kind, message) => pushToast(kind, message),
          });
        })();
      }
      return;
    }
    const tableButton = target.closest("[data-copy-table]") as HTMLButtonElement | null;
    if (tableButton) {
      event.preventDefault();
      const table = tableButton.closest(".table-wrap")?.querySelector("table");
      try {
        await navigator.clipboard.writeText(table ? tableText(table) : "");
        tableButton.textContent = t(language, "copiedShort");
        window.setTimeout(() => {
          tableButton.textContent = t(language, "copyTable");
        }, 1500);
      } catch {
        pushToast("error", t(language, "copyFailed"));
      }
      return;
    }
    const anchor = target.closest("a");
    if (!anchor || !path) {
      return;
    }
    const href = anchor.getAttribute("href");
    if (!href) {
      return;
    }
    event.preventDefault();
    await openHref(href, event.ctrlKey || event.metaKey ? "new" : "current");
  };

  const onPreviewAuxClick = (event: React.MouseEvent<HTMLDivElement>) => {
    if (event.button !== 1) {
      return;
    }
    const anchor = (event.target as HTMLElement).closest("a");
    const href = anchor?.getAttribute("href");
    if (!href) {
      return;
    }
    event.preventDefault();
    void openHref(href, "new");
  };

  useEffect(() => {
    const onKey = (event: KeyboardEvent) => {
      if (lightbox || !ready) return;
      if (event.altKey && !event.ctrlKey && (event.key === "ArrowLeft" || event.key === "ArrowRight")) {
        event.preventDefault();
        void goHistory(event.key === "ArrowLeft" ? -1 : 1);
        return;
      }
      const key = event.key.toLowerCase();
      if (event.key === "Escape") {
        closeFind();
        setMenu(null);
        setLightbox(null);
        setPalette(null);
        setShortcutsOpen(false);
        setContextMenu(null);
        return;
      }
      if (palette || shortcutsOpen) {
        return;
      }
      if (event.ctrlKey && event.shiftKey && key === "o") {
        event.preventDefault();
        setPalette("headings");
      } else if (event.ctrlKey && key === "o") {
        event.preventDefault();
        void pickFile();
      } else if (event.ctrlKey && key === "p") {
        event.preventDefault();
        setPalette("files");
      } else if (event.ctrlKey && key === "f") {
        event.preventDefault();
        openFind();
      } else if (event.key === "F3") {
        event.preventDefault();
        if (!findOpenRef.current) {
          openFind();
        }
        runFind(event.shiftKey ? -1 : 1);
      } else if (event.ctrlKey && (key === "=" || key === "+")) {
        event.preventDefault();
        changeFontScale(settingsRef.current.fontScale + 0.1);
      } else if (event.ctrlKey && key === "-") {
        event.preventDefault();
        changeFontScale(settingsRef.current.fontScale - 0.1);
      } else if (event.ctrlKey && key === "0") {
        event.preventDefault();
        changeFontScale(1);
      } else if (event.ctrlKey && key === "\\") {
        event.preventDefault();
        switchViewMode(viewModeRef.current === "preview" ? "source" : "preview");
      } else if (event.ctrlKey && key === "w") {
        event.preventDefault();
        if (activeTabIdRef.current) {
          void closeTab(activeTabIdRef.current);
        }
      } else if (event.ctrlKey && event.key === "Tab") {
        event.preventDefault();
        void cycleTab(event.shiftKey ? -1 : 1);
      } else if (event.ctrlKey && event.shiftKey && key === "t") {
        event.preventDefault();
        void reopenClosedTab();
      } else if (event.key === "F5") {
        event.preventDefault();
        void refresh();
      } else if (event.key === "F1" || (event.key === "?" && !isTypingTarget(event.target))) {
        event.preventDefault();
        setShortcutsOpen(true);
      }
    };
    const onWheel = (event: WheelEvent) => {
      if (lightbox || !event.ctrlKey || !ready) {
        return;
      }
      event.preventDefault();
      changeFontScale(settingsRef.current.fontScale + (event.deltaY > 0 ? -0.1 : 0.1));
    };
    window.addEventListener("keydown", onKey);
    window.addEventListener("wheel", onWheel, { passive: false });
    return () => {
      window.removeEventListener("keydown", onKey);
      window.removeEventListener("wheel", onWheel);
    };
  });

  useEffect(() => {
    const win = appWindow();
    if (!win) {
      return () => {
        nativeQueue.current = nativeQueue.current.then(unwatchMarkdown);
      };
    }
    const scheduleWindow = () => {
      if (!sessionReadyRef.current || closingRef.current) return;
      if (resizeTimerRef.current) clearTimeout(resizeTimerRef.current);
      resizeTimerRef.current = window.setTimeout(() => {
        if (!closingRef.current) void persistWindow();
      }, 300);
    };
    const unlistenResize = win.onResized(scheduleWindow);
    const unlistenMove = win.onMoved(scheduleWindow);
    const closeWindow = createWindowCloser(closingRef, async () => {
      await initialRestore.current;
      if (!sessionReadyRef.current) return false;
      if (saveTimerRef.current) clearTimeout(saveTimerRef.current);
      if (resizeTimerRef.current) clearTimeout(resizeTimerRef.current);
      return persistWindow(true);
    }, () => win.destroy(), (stage, error) => {
      const locale = resolveLanguage(settingsRef.current.language);
      if (stage === "destroy") {
        pushToast("error", String(error), [
          { label: t(locale, "close"), onClick: () => void closeWindow() },
        ], "destroy-failed");
        return;
      }
      const loaded = sessionReadyRef.current;
      setToasts((prev) => prev.filter((toast) =>
        toast.key !== "save-failed" && toast.key !== "restore-failed"));
      pushToast("error", t(locale, loaded ? "saveFailed" : "restoreFailed"), [
        { label: t(locale, loaded ? "retrySave" : "retryLoad"), onClick: async () => {
          if (!loaded) await retryRestore.current();
          await closeWindow();
        } },
        { label: t(locale, "exitWithoutSaving"), onClick: () => void closeWindow(true) },
      ], "exit-failed");
    });
    const unlistenClose = win.onCloseRequested((event) => {
      event.preventDefault();
      void closeWindow();
    });
    return () => {
      if (resizeTimerRef.current) clearTimeout(resizeTimerRef.current);
      if (saveTimerRef.current) clearTimeout(saveTimerRef.current);
      void unlistenResize.then((unlisten) => unlisten());
      void unlistenMove.then((unlisten) => unlisten());
      void unlistenClose.then((unlisten) => unlisten());
      nativeQueue.current = nativeQueue.current.then(unwatchMarkdown);
    };
  }, [persistWindow, pushToast]);

  useEffect(() => {
    if (!findOpen) {
      const root = previewRef.current;
      if (root) {
        clearFindMarks(root);
      }
      sourceRef.current?.clearFind();
      setFindStats({ current: 0, total: 0 });
      setFindMarks([]);
      return;
    }
    runFind(0);
  }, [findOpen, findQuery, html, path, viewMode, settings.findCaseSensitive, settings.findWholeWord, runFind]);

  const rememberActivePositionRef = useRef(rememberActivePosition);
  rememberActivePositionRef.current = rememberActivePosition;

  const updateProgressAndSpy = useCallback(() => {
    if (viewModeRef.current === "source") {
      if (pendingViewRef.current && !pendingViewRef.current.sourceReady) return;
      setProgress(sourceRef.current?.getScrollProgress() ?? 0);
      if (!outlineLockRef.current) {
        const line = sourceRef.current?.getTopLine() ?? 1;
        const heading = headingForLine(outlineRefState.current, line);
        if (heading) {
          setActiveOutlineId(heading.id);
        }
      }
      updateFindMarks();
      rememberActivePositionRef.current();
      return;
    }
    const root = previewRef.current;
    if (!root) {
      return;
    }
    const max = root.scrollHeight - root.clientHeight;
    setProgress(max <= 0 ? 0 : root.scrollTop / max);
    if (!outlineLockRef.current) {
      const headings = outlineRefState.current
        .map((item) => {
          const node = root.querySelector(`#${cssEscape(item.id)}`) as HTMLElement | null;
          return node ? { id: item.id, top: node.getBoundingClientRect().top } : null;
        })
        .filter((item): item is { id: string; top: number } => item !== null);
      const atBottom = max > 0 && root.scrollTop + root.clientHeight >= root.scrollHeight - 4;
      const visible = headings.filter((item) => item.top <= 120);
      const current = atBottom ? headings[headings.length - 1] : visible[visible.length - 1] ?? headings[0];
      if (current) {
        setActiveOutlineId(current.id);
      }
    }
    updateFindMarks();
    rememberActivePositionRef.current();
  }, [setActiveOutlineId, updateFindMarks]);

  useEffect(() => {
    const markUserScroll = (event: Event) => {
      if (event instanceof WheelEvent && event.ctrlKey) return;
      userScrolledRef.current = true;
      pendingViewRef.current = null;
      outlineLockRef.current = false;
    };
    const markKey = (event: KeyboardEvent) => {
      if (!event.altKey && !event.ctrlKey && !isTypingTarget(event.target) &&
        ["ArrowUp", "ArrowDown", "PageUp", "PageDown", "Home", "End", " "].includes(event.key)) {
        markUserScroll(event);
      }
    };
    const root = viewMode === "preview" ? previewRef.current : document.querySelector<HTMLElement>(".source-view");
    if (!root) return;
    root.addEventListener("wheel", markUserScroll, { passive: true });
    root.addEventListener("pointerdown", markUserScroll);
    window.addEventListener("keydown", markKey);
    let width = root.clientWidth;
    let height = root.clientHeight;
    const observer = new ResizeObserver(() => {
      if (width === root.clientWidth && height === root.clientHeight) return;
      width = root.clientWidth;
      height = root.clientHeight;
      if (userScrolledRef.current && lastPositionRef.current) {
        pendingViewRef.current = { position: lastPositionRef.current };
        userScrolledRef.current = false;
      }
      restorePendingView();
    });
    observer.observe(root);

    updateProgressAndSpy();
    root.addEventListener("scroll", updateProgressAndSpy, { passive: true });
    return () => {
      observer.disconnect();
      window.removeEventListener("keydown", markKey);
      root.removeEventListener("scroll", updateProgressAndSpy);
      root.removeEventListener("wheel", markUserScroll);
      root.removeEventListener("pointerdown", markUserScroll);
    };
  }, [outline, viewMode, html, updateProgressAndSpy, restorePendingView]);

  useEffect(() => {
    if (!activeOutlineId) {
      return;
    }
    outlineRef.current
      ?.querySelector(`[data-outline-id="${cssEscape(activeOutlineId)}"]`)
      ?.scrollIntoView({ block: "nearest" });
  }, [activeOutlineId, narrow, narrowSidebarOpen, settings.sidebarMode, settings.outlineCollapsed, collapsedIds]);

  useEffect(() => {
    document.querySelector(".tab.active")?.scrollIntoView({ block: "nearest", inline: "nearest" });
  }, [activeTabId, narrow]);

  useEffect(() => {
    const closeMenu = () => {
      setMenu(null);
      setContextMenu(null);
    };
    window.addEventListener("click", closeMenu);
    return () => window.removeEventListener("click", closeMenu);
  }, []);

  useEffect(() => {
    if (!path) {
      void refreshRecentExists(settings.recentFiles);
    }
  }, [path, settings.recentFiles, refreshRecentExists]);

  const docTitle = outline.find((item) => item.level === 1) ?? null;
  const outlineSource = docTitle ? outline.filter((item) => item.id !== docTitle.id) : outline;
  const visibleOutline = useMemo(() => {
    let skipLevel: number | null = null;
    return outlineSource.filter((item) => {
      if (skipLevel !== null && item.level > skipLevel) {
        return false;
      }
      skipLevel = collapsedIds.has(item.id) ? item.level : null;
      return true;
    });
  }, [collapsedIds, outlineSource]);

  const filteredSiblings = useMemo(() => {
    const needle = fileFilter.trim().toLowerCase();
    if (!needle) {
      return siblings;
    }
    return siblings.filter((item) => item.name.toLowerCase().includes(needle));
  }, [fileFilter, siblings]);

  const statsLabel = useMemo(() => formatReadingStats(language, readingStats(content)), [content, language]);
  const currentHeading = outline.find((item) => item.id === activeOutlineId)?.text ?? activeTab?.heading ?? null;
  const historyIndex = activeTab?.historyIndex ?? -1;
  const historyLength = activeTab?.history.length ?? 0;

  const paletteItems: PaletteItem[] = useMemo(() => {
    if (palette === "headings") {
      return outline.map((item) => ({
        id: item.id,
        title: item.text,
        indent: Math.max(0, item.level - 1),
      }));
    }
    const seen = new Set<string>();
    const items: PaletteItem[] = [];
    for (const file of [...settings.recentFiles, ...siblings.map((item) => item.path)]) {
      if (seen.has(file)) {
        continue;
      }
      seen.add(file);
      items.push({ id: file, title: fileName(file), subtitle: dirName(file) });
    }
    return items;
  }, [outline, palette, settings.recentFiles, siblings]);

  const themeTooltip =
    settings.theme === "system"
      ? tFill(language, "themeSystemTooltip", {
          resolved: t(language, theme === "dark" ? "themeDark" : "themeLight"),
        })
      : tFill(language, "themeTooltip", {
          mode: t(language, settings.theme === "dark" ? "themeDark" : "themeLight"),
        });

  const showFiles = narrow
    ? narrowSidebarOpen && settings.sidebarMode === "files"
    : !settings.filesCollapsed;
  const showOutline = narrow
    ? narrowSidebarOpen && settings.sidebarMode === "outline"
    : !settings.outlineCollapsed;

  const leftPaneWidth = narrow && showOutline ? "outlineWidth" : "filesWidth";
  const outlineList = (
    <>
      {docTitle && (
        <button
          className="outline-doc-title"
          data-outline-id={docTitle.id}
          aria-current={activeOutlineId === docTitle.id ? "location" : undefined}
          title={docTitle.text}
          onClick={() => {
            userScrolledRef.current = true;
            pendingViewRef.current = null;
            outlineLockRef.current = true;
            setActiveOutlineId(docTitle.id);
            if (viewMode === "source") {
              sourceRef.current?.scrollToLine(1);
            } else if (previewRef.current) {
              previewRef.current.scrollTop = 0;
            }
            rememberActivePosition();
          }}
        >
          {docTitle.text}
        </button>
      )}
      {outline.length === 0 && <p className="sidebar-empty">{t(language, "noHeadings")}</p>}
      {visibleOutline.map((item) => {
        const itemIndex = outline.findIndex((entry) => entry.id === item.id);
        const hasChildren = (outline[itemIndex + 1]?.level ?? 0) > item.level;
        return (
          <div key={item.id} className={`outline-row level-${item.level}`}>
            {hasChildren ? (
              <button
                aria-expanded={!collapsedIds.has(item.id)}
                aria-label={item.text}
                className={`outline-fold ${collapsedIds.has(item.id) ? "collapsed" : ""}`}
                onClick={() =>
                  setCollapsedIds((prev) => {
                    const next = new Set(prev);
                    if (next.has(item.id)) {
                      next.delete(item.id);
                    } else {
                      next.add(item.id);
                    }
                    return next;
                  })
                }
              >
                {collapsedIds.has(item.id) ? "▸" : "▾"}
              </button>
            ) : (
              <span className="outline-fold-spacer" />
            )}
            <button
              data-outline-id={item.id}
              aria-current={activeOutlineId === item.id ? "location" : undefined}
              className={`outline-item level-${item.level} ${activeOutlineId === item.id ? "active" : ""}`}
              title={item.text}
              onClick={() => jumpToHeading(item)}
            >
              <span>{item.text}</span>
            </button>
          </div>
        );
      })}
    </>
  );

  const filesList = (
    <>
      <label className="file-search">
        <Icon name="search" />
        <input
          type="search"
          aria-label={t(language, "filterFiles")}
          className="file-filter"
          value={fileFilter}
          placeholder={t(language, "filterFiles")}
          onChange={(event) => setFileFilter(event.target.value)}
          onKeyDown={(event) => {
            if (event.key === "Escape") {
              setFileFilter("");
            }
          }}
        />
      </label>
      {filteredSiblings.length === 0 ? (
        <div className="sidebar-empty" role="status">
          {siblings.length === 0 ? t(language, "noFiles") : t(language, "noMatchFilesLong")}
          {fileFilter.trim() && (
            <button onClick={() => setFileFilter("")}>{t(language, "clearFilter")}</button>
          )}
        </div>
      ) : (
        filteredSiblings.map((item) => (
          <button
            key={item.path}
            className={`outline-item file-item ${path && samePath(item.path, path) ? "active" : ""}`}
            title={item.path}
            onClick={(event) =>
              void openDocument(item.path, {
                target: event.ctrlKey || event.metaKey ? "new" : "current",
              })
            }
            onAuxClick={(event) => {
              if (event.button === 1) {
                event.preventDefault();
                void openDocument(item.path, { target: "new" });
              }
            }}
          >
            <Icon name="file" />
            <span>{highlightName(item.name, fileFilter.trim())}</span>
          </button>
        ))
      )}
      {path && fileFilter.trim() && !filteredSiblings.some((item) => samePath(item.path, path)) && (
        <div className="reading-now">
          <span>{t(language, "readingNow")}</span>
          <strong title={path}>{fileName(path)}</strong>
        </div>
      )}
    </>
  );

  if (!ready) {
    return <div className="app-shell" />;
  }

  return (
    <div className={`app-shell ${dragging ? "dragging" : ""}`}>
      <header className="toolbar">
        <div className="toolbar-left">
          <Icon name="brand" />
          <button
            className="icon-btn"
            title={t(language, "filesPane")}
            aria-label={t(language, "filesPane")}
            aria-pressed={showFiles}
            onClick={() => {
              if (narrow) {
                setNarrowSidebarOpen((value) => (settings.sidebarMode === "files" ? !value : true));
                void persist({ ...snapshotSession(), sidebarMode: "files" });
              } else {
                void persist({ ...snapshotSession(), filesCollapsed: !settings.filesCollapsed });
              }
            }}
          >
            <Icon name="files" />
          </button>
          <button className="icon-btn" title={shortcutHint(language, "open")} onClick={() => void pickFile()}>
            <Icon name="open" />
          </button>
          <button
            className="icon-btn"
            title={shortcutHint(language, "back")}
            onClick={() => void goHistory(-1)}
            disabled={historyIndex <= 0}
          >
            <Icon name="back" />
          </button>
          <button
            className="icon-btn"
            title={shortcutHint(language, "forward")}
            onClick={() => void goHistory(1)}
            disabled={historyIndex < 0 || historyIndex >= historyLength - 1}
          >
            <Icon name="forward" />
          </button>
        </div>
        <div
          className="tab-strip"
          onWheel={(event) => {
            if (!event.ctrlKey && !event.metaKey && !event.deltaX) {
              event.currentTarget.scrollLeft += event.deltaY;
            }
          }}
        >
          {tabs.length === 0 && <div className="tab-placeholder">{t(language, "appName")}</div>}
          {tabs.map((tab) => {
            const heading = tab.id === activeTabId ? currentHeading : tab.heading;
            return (
              <div key={tab.id} className={`tab ${tab.id === activeTabId ? "active" : ""}`}>
                <button
                  aria-pressed={tab.id === activeTabId}
                  className="tab-select"
                  title={heading ? `${tab.path} · ${heading}` : tab.path}
                  onClick={() => void activateTab(tab.id)}
                  onMouseDown={(event) => {
                    if (event.button === 1) {
                      event.preventDefault();
                      void closeTab(tab.id);
                    }
                  }}
                  onContextMenu={(event) => {
                    event.preventDefault();
                    event.stopPropagation();
                    setContextMenu({
                      x: event.clientX,
                      y: event.clientY,
                      items: [
                        { id: "close", label: t(language, "close"), onClick: () => void closeTab(tab.id) },
                        { id: "closeOthers", label: t(language, "closeOthers"), onClick: () => void closeOtherTabs(tab.id) },
                        { id: "closeRight", label: t(language, "closeRight"), onClick: () => void closeTabsToRight(tab.id) },
                        {
                          id: "copyPath",
                          label: t(language, "copyPath"),
                          onClick: () => {
                            void navigator.clipboard.writeText(tab.path);
                            pushToast("success", t(language, "copiedPath"));
                          },
                        },
                        {
                          id: "reveal",
                          label: t(language, "revealInFolder"),
                          onClick: () => {
                            void revealItemInDir(tab.path);
                          },
                        },
                      ],
                    });
                  }}
                >
                  <Icon name="file" />
                  <span className="tab-label">
                    <span>{tab.title}</span>
                    {heading ? <small>{heading}</small> : null}
                  </span>
                </button>
                <button
                  className="tab-close"
                  aria-label={`${t(language, "closeTab")} · ${tab.title}`}
                  title={t(language, "closeTab")}
                  onClick={() => void closeTab(tab.id)}
                >
                  ×
                </button>
              </div>
            );
          })}
        </div>
        <div className="toolbar-right">
          <div className="view-switch">
            <button className={viewMode === "preview" ? "active" : ""} disabled={!path} onClick={() => switchViewMode("preview")}>
              {t(language, "preview")}
            </button>
            <button
              className={viewMode === "source" ? "active" : ""}
              disabled={!path}
              title={shortcutHint(language, "toggleView", "source")}
              onClick={() => switchViewMode("source")}
            >
              {t(language, "source")}
            </button>
          </div>
          <button className="icon-btn" title={shortcutHint(language, "find")} onClick={openFind} disabled={!path}>
            <Icon name="search" />
          </button>
          <div className="menu-wrap" onClick={(event) => event.stopPropagation()}>
            <button
              className="icon-btn type-btn"
              aria-expanded={menu === "type"}
              title={t(language, "readingStyle")}
              onClick={() => setMenu(menu === "type" ? null : "type")}
            >
              Aa
            </button>
            {menu === "type" && (
              <div className="menu-panel settings-panel">
                <label>
                  {t(language, "fontSize")}
                  <div className="font-row">
                    <button type="button" onClick={() => changeFontScale(settings.fontScale - 0.1)}>
                      A-
                    </button>
                    <button type="button" onClick={() => changeFontScale(1)}>
                      {Math.round(settings.fontScale * 100)}%
                    </button>
                    <button type="button" onClick={() => changeFontScale(settings.fontScale + 0.1)}>
                      A+
                    </button>
                  </div>
                </label>
                <label>
                  {t(language, "lineSpacing")}
                  <div className="width-row">
                    {(["compact", "standard", "relaxed"] as LineSpacing[]).map((spacing) => (
                      <button
                        key={spacing}
                        type="button"
                        aria-pressed={settings.lineSpacing === spacing}
                        className={settings.lineSpacing === spacing ? "active" : ""}
                        onClick={() => void persist({ ...snapshotSession(), lineSpacing: spacing })}
                      >
                        {t(
                          language,
                          spacing === "compact" ? "spacingCompact" : spacing === "relaxed" ? "spacingRelaxed" : "spacingStandard",
                        )}
                      </button>
                    ))}
                  </div>
                </label>
                <label>
                  {t(language, "readingWidth")}
                  <div className="width-row">
                    {(["narrow", "standard", "wide"] as ReadingWidth[]).map((width) => (
                      <button
                        key={width}
                        type="button"
                        aria-pressed={settings.readingWidth === width}
                        className={settings.readingWidth === width ? "active" : ""}
                        onClick={() => void persist({ ...snapshotSession(), readingWidth: width })}
                      >
                        {t(language, width === "narrow" ? "widthNarrow" : width === "wide" ? "widthWide" : "widthStandard")}
                      </button>
                    ))}
                  </div>
                </label>
              </div>
            )}
          </div>
          <button
            className="icon-btn"
            title={themeTooltip}
            onClick={() => void persist({ ...snapshotSession(), theme: nextTheme(settings.theme) })}
          >
            <Icon name={settings.theme === "light" ? "theme-light" : settings.theme === "dark" ? "theme-dark" : "theme-system"} />
          </button>
          <button
            className="icon-btn"
            title={t(language, "outlinePane")}
            aria-label={t(language, "outlinePane")}
            aria-pressed={showOutline}
            onClick={() => {
              if (narrow) {
                setNarrowSidebarOpen((value) => (settings.sidebarMode === "outline" ? !value : true));
                void persist({ ...snapshotSession(), sidebarMode: "outline" });
              } else {
                void persist({ ...snapshotSession(), outlineCollapsed: !settings.outlineCollapsed });
              }
            }}
          >
            <Icon name="outline" />
          </button>
          <div className="menu-wrap" onClick={(event) => event.stopPropagation()}>
            <button
              className="icon-btn"
              title={t(language, "recent")}
              onClick={() => {
                const next = menu === "recent" ? null : "recent";
                setMenu(next);
                if (next === "recent") {
                  void refreshRecentExists(settings.recentFiles);
                }
              }}
            >
              <Icon name="recent" />
            </button>
            {menu === "recent" && (
              <div className="menu-panel">
                {settings.recentFiles.length === 0 && <div className="menu-empty">{t(language, "noRecent")}</div>}
                {settings.recentFiles.map((item) => {
                  const missing = recentExists[item] === false;
                  return (
                    <button
                      key={item}
                      className={`menu-item ${missing ? "missing" : ""}`}
                      title={item}
                      onClick={() => {
                        setMenu(null);
                        if (missing) {
                          pushToast("error", t(language, "fileMissing"), [
                            {
                              label: t(language, "removeRecent"),
                              onClick: () => {
                                void persist({
                                  ...snapshotSession(),
                                  recentFiles: settingsRef.current.recentFiles.filter((file) => file !== item),
                                });
                              },
                            },
                          ]);
                          return;
                        }
                        void openDocument(item);
                      }}
                    >
                      {fileName(item)}
                      <small>{dirName(item)}</small>
                    </button>
                  );
                })}
                {settings.recentFiles.length > 0 && (
                  <button className="menu-item" onClick={() => void persist({ ...snapshotSession(), recentFiles: [] })}>
                    {t(language, "clearRecent")}
                  </button>
                )}
              </div>
            )}
          </div>
          <div className="menu-wrap" onClick={(event) => event.stopPropagation()}>
            <button className="icon-btn" title={t(language, "settings")} onClick={() => setMenu(menu === "settings" ? null : "settings")}>
              <Icon name="settings" />
            </button>
            {menu === "settings" && (
              <div className="menu-panel settings-panel">
                <label>
                  {t(language, "theme")}
                  <select
                    value={settings.theme}
                    onChange={(event) => void persist({ ...snapshotSession(), theme: event.target.value as ThemePreference })}
                  >
                    <option value="system">{t(language, "themeSystem")}</option>
                    <option value="light">{t(language, "themeLight")}</option>
                    <option value="dark">{t(language, "themeDark")}</option>
                  </select>
                </label>
                <label>
                  {t(language, "language")}
                  <select
                    value={settings.language}
                    onChange={(event) =>
                      void persist({ ...snapshotSession(), language: event.target.value as LanguagePreference })
                    }
                  >
                    <option value="system">{t(language, "languageSystem")}</option>
                    <option value="zh">{t(language, "languageZh")}</option>
                    <option value="en">{t(language, "languageEn")}</option>
                  </select>
                </label>
                <label className="menu-check">
                  <input
                    type="checkbox"
                    checked={settings.invertFigures}
                    onChange={(event) => void persist({ ...snapshotSession(), invertFigures: event.target.checked })}
                  />
                  {t(language, "invertFigures")}
                </label>
                <label className="menu-check">
                  <input
                    type="checkbox"
                    checked={settings.figureFit}
                    onChange={(event) => {
                      const figureFit = event.target.checked;
                      void persist({ ...snapshotSession(), figureFit });
                      if (previewRef.current) {
                        applyFigureFitMode(previewRef.current, figureFit, language);
                      }
                    }}
                  />
                  {t(language, "fitWidth")}
                </label>
                <button className="menu-item" disabled={!path} onClick={() => void refresh()}>
                  {shortcutHint(language, "refresh")}
                </button>
                <button className="menu-item" onClick={() => setShortcutsOpen(true)}>
                  {shortcutHint(language, "shortcuts")}
                </button>
              </div>
            )}
          </div>
        </div>
        <div className="read-progress" style={{ width: `${Math.round(progress * 1000) / 10}%` }} />
      </header>

      {findOpen && (
        <FindBar
          language={language}
          query={findQuery}
          current={findStats.current}
          total={findStats.total}
          caseSensitive={settings.findCaseSensitive}
          wholeWord={settings.findWholeWord}
          onQuery={(value) => {
            setFindQuery(value);
            setFindIndex(0);
          }}
          onToggleCase={() => void persist({ ...snapshotSession(), findCaseSensitive: !settings.findCaseSensitive })}
          onToggleWord={() => void persist({ ...snapshotSession(), findWholeWord: !settings.findWholeWord })}
          onNext={() => runFind(1)}
          onPrev={() => runFind(-1)}
          onClose={closeFind}
        />
      )}

      <div className="workspace">
        {(narrow ? narrowSidebarOpen : showFiles) && (
          <>
            <aside
              className={`outline files-pane ${narrow ? "merged" : ""}`}
              ref={narrow && settings.sidebarMode === "outline" ? outlineRef : undefined}
              style={{ width: clampPaneWidth(settings[leftPaneWidth]) }}
            >
              {narrow && (
                <div className="sidebar-tabs">
                  {(["outline", "files"] as SidebarMode[]).map((mode) => (
                    <button
                      key={mode}
                      aria-pressed={settings.sidebarMode === mode}
                      className={settings.sidebarMode === mode ? "active" : ""}
                      onClick={() => void persist({ ...snapshotSession(), sidebarMode: mode })}
                    >
                      {t(language, mode)}
                    </button>
                  ))}
                </div>
              )}
              {!narrow && (
                <div className="pane-label">
                  <Icon name="open" />
                  {t(language, "files")}
                </div>
              )}
              {narrow && settings.sidebarMode === "outline" ? outlineList : filesList}
            </aside>
            <div
              className="outline-resizer"
              onMouseDown={(event) => {
                event.preventDefault();
                const startX = event.clientX;
                const startWidth = event.currentTarget.previousElementSibling?.clientWidth ?? settingsRef.current[leftPaneWidth];
                const onMove = (moveEvent: MouseEvent) => {
                  const width = clampPaneWidth(startWidth + moveEvent.clientX - startX);
                  const next = { ...settingsRef.current, [leftPaneWidth]: width };
                  settingsRef.current = next;
                  setSettings(next);
                };
                const onUp = () => {
                  window.removeEventListener("mousemove", onMove);
                  window.removeEventListener("mouseup", onUp);
                  void persist({ ...snapshotSession(), [leftPaneWidth]: settingsRef.current[leftPaneWidth] });
                };
                window.addEventListener("mousemove", onMove);
                window.addEventListener("mouseup", onUp);
              }}
            />
          </>
        )}

        <main className="content">
          {!path ? (
            <div className="empty-state">
              <div className="empty-card">
                <h1>{t(language, "emptyTitle")}</h1>
                <p>{t(language, "emptyHint")}</p>
                <button className="empty-open" onClick={() => void pickFile()}>
                  {t(language, "open")}
                </button>
                {settings.recentFiles.length > 0 && (
                  <div className="empty-recent">
                    <h2>{t(language, "emptyRecent")}</h2>
                    {settings.recentFiles.slice(0, 8).map((item) => (
                      <button
                        key={item}
                        className={`recent-row ${recentExists[item] === false ? "missing" : ""}`}
                        onClick={() => void openDocument(item)}
                      >
                        <span>
                          {fileName(item)}
                          <small>{dirName(item)}</small>
                        </span>
                      </button>
                    ))}
                  </div>
                )}
              </div>
            </div>
          ) : loadError ? (
            <div className="empty-state">
              <div className="empty-card">
                <h1>{t(language, "unreadableFile")}</h1>
                <p>{loadError}</p>
                <button className="empty-open" onClick={() => void refresh()}>
                  {t(language, "retryLoad")}
                </button>
              </div>
            </div>
          ) : viewMode === "source" ? (
            <SourceView ref={sourceRef} content={content} theme={theme} onScroll={updateProgressAndSpy} />
          ) : (
            <div
              ref={previewRef}
              className={`preview markdown-body ${settings.invertFigures ? "invert-figures" : ""}`}
              onClick={(event) => void onPreviewClick(event)}
              onAuxClick={onPreviewAuxClick}
              dangerouslySetInnerHTML={{ __html: html }}
            />
          )}
          {findOpen && findMarks.length > 0 && (
            <div className="find-rail">
              {findMarks.map((mark, index) => (
                <i key={`${mark.ratio}-${index}`} className={mark.current ? "current" : ""} style={{ top: `${mark.ratio * 100}%` }} />
              ))}
            </div>
          )}
        </main>

        {!narrow && showOutline && (
          <>
            <div
              className="outline-resizer"
              onMouseDown={(event) => {
                event.preventDefault();
                const startX = event.clientX;
                const startWidth = event.currentTarget.nextElementSibling?.clientWidth ?? settingsRef.current.outlineWidth;
                const onMove = (moveEvent: MouseEvent) => {
                  const width = clampPaneWidth(startWidth - (moveEvent.clientX - startX));
                  const next = { ...settingsRef.current, outlineWidth: width };
                  settingsRef.current = next;
                  setSettings(next);
                };
                const onUp = () => {
                  window.removeEventListener("mousemove", onMove);
                  window.removeEventListener("mouseup", onUp);
                  void persist({ ...snapshotSession(), outlineWidth: settingsRef.current.outlineWidth });
                };
                window.addEventListener("mousemove", onMove);
                window.addEventListener("mouseup", onUp);
              }}
            />
            <aside className="outline outline-pane" ref={outlineRef} style={{ width: clampPaneWidth(settings.outlineWidth) }}>
              <div className="pane-label">
                <Icon name="outline" />
                {t(language, "outline")}
              </div>
              {outlineList}
            </aside>
          </>
        )}
      </div>

      <StatusBar
        language={language}
        path={path}
        heading={currentHeading}
        encoding={encoding}
        statsLabel={statsLabel}
        progress={progress}
        fontScale={settings.fontScale}
        reloadLabel={reloadLabel}
        reloadFresh={reloadFresh}
        onCopyPath={() => {
          if (!path) {
            return;
          }
          void navigator.clipboard.writeText(path);
          pushToast("success", t(language, "copiedPath"));
        }}
        onResetFont={() => changeFontScale(1)}
        onContextMenu={(event) => {
          if (!path) {
            return;
          }
          event.preventDefault();
          setContextMenu({
            x: event.clientX,
            y: event.clientY,
            items: [
              {
                id: "copyPath",
                label: t(language, "copyPath"),
                onClick: () => {
                  void navigator.clipboard.writeText(path);
                  pushToast("success", t(language, "copiedPath"));
                },
              },
              {
                id: "reveal",
                label: t(language, "revealInFolder"),
                onClick: () => {
                  void revealItemInDir(path);
                },
              },
              {
                id: "copyName",
                label: t(language, "copyFileName"),
                onClick: () => {
                  void navigator.clipboard.writeText(fileName(path));
                  pushToast("success", t(language, "copiedName"));
                },
              },
            ],
          });
        }}
      />

      <ToastHost toasts={toasts} onDismiss={dismissToast} />
      {dragging && (
        <div className="drop-overlay">
          <div className="drop-card">{t(language, "dropHint")}</div>
        </div>
      )}
      {lightbox && (
        <Lightbox
          payload={lightbox}
          language={language}
          onClose={() => setLightbox(null)}
          onClosedFocus={() => {
            if (lightbox.originId) {
              (previewRef.current?.querySelector(`[data-figure-id="${lightbox.originId}"]`) as HTMLElement | null)?.focus({ preventScroll: true });
            }
          }}
        />
      )}
      {palette && (
        <Palette
          language={language}
          placeholder={t(language, palette === "files" ? "paletteFiles" : "paletteHeadings")}
          items={paletteItems}
          onClose={() => setPalette(null)}
          onConfirm={(item, openNew) => {
            setPalette(null);
            if (palette === "headings") {
              const heading = outline.find((entry) => entry.id === item.id);
              if (heading) {
                jumpToHeading(heading);
              }
              return;
            }
            void openDocument(item.id, { target: openNew ? "new" : "current" });
          }}
        />
      )}
      {shortcutsOpen && <ShortcutsDialog language={language} onClose={() => setShortcutsOpen(false)} />}
      {contextMenu && (
        <ContextMenu x={contextMenu.x} y={contextMenu.y} items={contextMenu.items} onClose={() => setContextMenu(null)} />
      )}
    </div>
  );
}

function cssEscape(value: string) {
  if (typeof CSS !== "undefined" && typeof CSS.escape === "function") {
    return CSS.escape(value);
  }
  return value.replace(/"/g, '\\"');
}
