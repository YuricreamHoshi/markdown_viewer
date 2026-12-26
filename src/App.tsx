import { useCallback, useEffect, useMemo, useRef, useState } from "react";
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
import { applyFigureFitMode, enhanceCodeBlocks, enhanceFigures } from "./figures";
import { applyFind, clearFindMarks, collectFindMarks } from "./find";
import { resolveLanguage, t, tFill } from "./i18n";
import { collectRelatedHrefs, renderMarkdown } from "./markdown";
import { dirName, fileName, isMarkdownName, samePath } from "./paths";
import { clampFontScale, DEFAULT_SETTINGS, migrateSettings, READING_WIDTH_PX } from "./settings";
import { isTypingTarget, shortcutHint } from "./shortcuts";
import { formatClock, formatReadingStats, readingStats } from "./stats";
import type {
  FindMark,
  HistoryEntry,
  LanguagePreference,
  LightboxPayload,
  OpenPathOptions,
  OutlineItem,
  ReadingWidth,
  ResolvedTheme,
  Settings,
  SidebarMode,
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

function applyPendingView(
  root: HTMLElement,
  pending: { hash?: string | null; scrollTop?: number } | null,
) {
  if (!pending) {
    return;
  }
  if (pending.hash) {
    const hash = decodeURIComponent(pending.hash);
    const target = root.querySelector(`#${cssEscape(hash)}`) as HTMLElement | null;
    target?.scrollIntoView({ block: "start" });
    flashHeading(target);
  } else if (typeof pending.scrollTop === "number") {
    root.scrollTop = pending.scrollTop;
  }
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

function clampOutlineWidth(value: number) {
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
  const tabStripRef = useRef<HTMLDivElement | null>(null);
  const pendingViewRef = useRef<{ hash?: string | null; scrollTop?: number } | null>(null);
  const enhanceGenerationRef = useRef(0);
  const [settings, setSettings] = useState<Settings>(DEFAULT_SETTINGS);
  const [ready, setReady] = useState(false);
  const [path, setPath] = useState<string | null>(null);
  const [content, setContent] = useState("");
  const [encoding, setEncoding] = useState("UTF-8");
  const [html, setHtml] = useState("");
  const [outline, setOutline] = useState<OutlineItem[]>([]);
  const [dragging, setDragging] = useState(false);
  const [findOpen, setFindOpen] = useState(false);
  const [findQuery, setFindQuery] = useState("");
  const [findIndex, setFindIndex] = useState(0);
  const [findStats, setFindStats] = useState({ current: 0, total: 0 });
  const [findMarks, setFindMarks] = useState<FindMark[]>([]);
  const [history, setHistory] = useState<HistoryEntry[]>([]);
  const [historyIndex, setHistoryIndex] = useState(-1);
  const [previewEpoch, setPreviewEpoch] = useState(0);
  const [tabs, setTabs] = useState<TabEntry[]>([]);
  const [siblings, setSiblings] = useState<SiblingFile[]>([]);
  const [activeOutlineId, setActiveOutlineId] = useState<string | null>(null);
  const [collapsedIds, setCollapsedIds] = useState<Set<string>>(new Set());
  const [menu, setMenu] = useState<"recent" | "settings" | null>(null);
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
  const historyIndexRef = useRef(-1);
  const pathRef = useRef<string | null>(null);
  const settingsRef = useRef(settings);
  const contentRef = useRef(content);
  const findQueryRef = useRef(findQuery);
  const findIndexRef = useRef(findIndex);
  const outlineRefState = useRef(outline);
  const tabsRef = useRef(tabs);
  const closedTabsRef = useRef<string[]>([]);
  const findOpenRef = useRef(findOpen);

  const language = resolveLanguage(settings.language);
  const theme: ResolvedTheme =
    settings.theme === "system" ? systemTheme() : settings.theme;
  void themeTick;

  useEffect(() => {
    historyIndexRef.current = historyIndex;
  }, [historyIndex]);
  useEffect(() => {
    pathRef.current = path;
  }, [path]);
  useEffect(() => {
    settingsRef.current = settings;
  }, [settings]);
  useEffect(() => {
    contentRef.current = content;
  }, [content]);
  useEffect(() => {
    findQueryRef.current = findQuery;
  }, [findQuery]);
  useEffect(() => {
    findIndexRef.current = findIndex;
  }, [findIndex]);
  useEffect(() => {
    outlineRefState.current = outline;
  }, [outline]);
  useEffect(() => {
    tabsRef.current = tabs;
  }, [tabs]);
  useEffect(() => {
    findOpenRef.current = findOpen;
  }, [findOpen]);

  const persist = useCallback(async (next: Settings) => {
    setSettings(next);
    try {
      await saveSettings(next);
    } catch {
      // Keep UI usable even if settings cannot be written.
    }
  }, []);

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

  const updateTitle = useCallback(async (filePath: string | null) => {
    const title = filePath ? `${fileName(filePath)} - Markdown Viewer` : "Markdown Viewer";
    await appWindow()?.setTitle(title);
  }, []);

  const applyMarkdown = useCallback((source: string, preserveScroll: boolean) => {
    const previousScroll = previewRef.current?.scrollTop ?? 0;
    const rendered = renderMarkdown(source);
    if (preserveScroll && !pendingViewRef.current?.hash) {
      pendingViewRef.current = { scrollTop: previousScroll };
    }
    setHtml(
      DOMPurify.sanitize(rendered.html, {
        ADD_ATTR: ["id", "checked", "disabled", "data-diagram-type", "data-copy"],
      }),
    );
    setOutline(rendered.outline);
    setPreviewEpoch((value) => value + 1);
  }, []);

  const refreshSiblings = useCallback(async (filePath: string) => {
    try {
      setSiblings(await listMarkdownSiblings(filePath));
    } catch {
      setSiblings([]);
    }
  }, []);

  const refreshRecentExists = useCallback(async (files: string[]) => {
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
      setRecentExists(next);
    } catch {
      setRecentExists({});
    }
  }, []);

  const currentScrollTop = () => {
    if (settingsRef.current.viewMode === "source") {
      return 0;
    }
    return previewRef.current?.scrollTop ?? 0;
  };

  const openPath = useCallback(
    async (nextPath: string, options?: OpenPathOptions) => {
      const target = options?.target ?? "current";
      try {
        const file = await readMarkdown(nextPath);
        const previousPath = pathRef.current;
        const currentScroll = currentScrollTop();
        pendingViewRef.current = {
          hash: options?.hash,
          scrollTop: options?.restoreScroll ?? (options?.hash ? undefined : 0),
        };
        setPath(file.path);
        setContent(file.content);
        setEncoding(file.encoding.toUpperCase());
        applyMarkdown(file.content, false);
        await watchMarkdown(file.path, collectRelatedHrefs(file.content));
        await updateTitle(file.path);
        await refreshSiblings(file.path);

        const prevTabs = tabsRef.current;
        let nextTabs = prevTabs;
        if (!prevTabs.some((tab) => samePath(tab.path, file.path))) {
          if (target === "new" || prevTabs.length === 0 || !previousPath) {
            nextTabs = [...prevTabs, { path: file.path, title: fileName(file.path) }];
          } else {
            nextTabs = prevTabs.map((tab) =>
              samePath(tab.path, previousPath)
                ? { path: file.path, title: fileName(file.path) }
                : tab,
            );
          }
        }
        tabsRef.current = nextTabs;
        setTabs(nextTabs);

        const nextRecent = [
          file.path,
          ...settingsRef.current.recentFiles.filter((item) => item !== file.path),
        ].slice(0, 10);
        await persist({
          ...settingsRef.current,
          lastFile: file.path,
          recentFiles: nextRecent,
          openTabs: nextTabs.map((tab) => tab.path),
        });

        if (options?.pushHistory !== false) {
          setHistory((prev) => {
            const trimmed = prev.slice(0, historyIndexRef.current + 1);
            if (trimmed.length > 0) {
              trimmed[trimmed.length - 1] = {
                ...trimmed[trimmed.length - 1],
                scrollTop: currentScroll,
              };
            }
            const nextHistory = [
              ...trimmed,
              { path: file.path, hash: options?.hash ?? null, scrollTop: options?.restoreScroll ?? 0 },
            ];
            setHistoryIndex(nextHistory.length - 1);
            return nextHistory;
          });
        }
      } catch (err) {
        pushToast("error", typeof err === "string" ? err : t(language, "openFailed"));
      }
    },
    [applyMarkdown, language, persist, pushToast, refreshSiblings, updateTitle],
  );

  useEffect(() => {
    let cancelled = false;
    (async () => {
      try {
        const mermaidWarmup = prepareMermaid(systemTheme());
        const loaded = migrateSettings(await loadSettings().catch(() => DEFAULT_SETTINGS));
        if (cancelled) {
          return;
        }
        setSettings(loaded);
        const win = appWindow();
        if (win && loaded.window) {
          await win.setSize(new LogicalSize(loaded.window.width, loaded.window.height));
          if (loaded.window.x != null && loaded.window.y != null) {
            await win.setPosition(new LogicalPosition(loaded.window.x, loaded.window.y));
          }
          if (loaded.window.maximized) {
            await win.maximize();
          }
        }
        const resolvedTheme: ResolvedTheme =
          loaded.theme === "system" ? systemTheme() : loaded.theme;
        await Promise.all([mermaidWarmup, prepareMermaid(resolvedTheme)]);
        if (cancelled) {
          return;
        }
        setReady(true);
        const startup = await getStartupFile().catch(() => null);
        const initial = startup || loaded.lastFile;
        if (loaded.openTabs.length > 0) {
          setTabs(loaded.openTabs.map((item) => ({ path: item, title: fileName(item) })));
        }
        if (initial) {
          await openPath(initial, { pushHistory: true, restoreScroll: 0, target: "new" });
        } else {
          await updateTitle(null);
          await refreshRecentExists(loaded.recentFiles);
        }
      } catch {
        if (!cancelled) {
          setReady(true);
        }
      }
    })();
    return () => {
      cancelled = true;
    };
    // Initial restore only.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  useEffect(() => {
    document.documentElement.dataset.theme = theme;
    document.documentElement.lang = language === "zh" ? "zh-CN" : "en";
    document.documentElement.style.setProperty("--font-scale", String(settings.fontScale));
    document.documentElement.style.setProperty("--prose", `${READING_WIDTH_PX[settings.readingWidth]}px`);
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
  }, [theme, language, settings.theme, settings.fontScale, settings.readingWidth]);

  useEffect(() => {
    const media = window.matchMedia("(prefers-color-scheme: dark)");
    const onChange = () => setThemeTick((value) => value + 1);
    media.addEventListener("change", onChange);
    return () => media.removeEventListener("change", onChange);
  }, []);

  const updateFindMarks = useCallback(() => {
    if (!findOpenRef.current) {
      setFindMarks([]);
      return;
    }
    if (settingsRef.current.viewMode === "source") {
      setFindMarks(sourceRef.current?.collectFindMarks() ?? []);
      return;
    }
    const root = previewRef.current;
    setFindMarks(root ? collectFindMarks(root) : []);
  }, []);

  const runFind = useCallback(
    (direction: 1 | -1 | 0 = 0) => {
      const nextIndex = direction === 0 ? findIndexRef.current : findIndexRef.current + direction;
      if (settingsRef.current.viewMode === "source") {
        const result = sourceRef.current?.applyFind(findQueryRef.current, nextIndex, {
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
      settingsRef.current.viewMode === "source"
        ? sourceRef.current?.getSelectedText() ?? ""
        : window.getSelection()?.toString() ?? "";
    if (selected.trim()) {
      setFindQuery(selected.trim());
      setFindIndex(0);
    }
    setFindOpen(true);
  }, []);

  useEffect(() => {
    if (!ready || !path || settings.viewMode !== "preview" || !html) {
      return;
    }
    const root = previewRef.current;
    if (!root) {
      return;
    }

    const generation = enhanceGenerationRef.current + 1;
    enhanceGenerationRef.current = generation;
    const isCurrent = () => enhanceGenerationRef.current === generation;
    const pending = pendingViewRef.current;

    applyPendingView(root, pending);
    enhanceCodeBlocks(root, language);

    let cancelled = false;
    (async () => {
      const imagesDone = loadPreviewImages(root, path, isCurrent);
      const mermaidDone = renderMermaidDiagrams(root, theme, language, isCurrent);
      const plantumlDone = renderPlantumlDiagrams(root, language, isCurrent);

      await mermaidDone;
      if (cancelled || !isCurrent()) {
        return;
      }
      applyPendingView(root, pendingViewRef.current);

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
      enhanceCodeBlocks(root, language);
      applyPendingView(root, pendingViewRef.current);
      pendingViewRef.current = null;
      if (findQueryRef.current && findOpenRef.current) {
        runFind(0);
      }
    })();

    return () => {
      cancelled = true;
    };
  }, [ready, previewEpoch, html, path, settings.viewMode, language, theme, runFind, pushToast]);

  useEffect(() => {
    if (!appWindow()) {
      return;
    }
    const unlistenPromise = listen<string>("markdown-changed", async (event) => {
      const current = pathRef.current;
      if (!current) {
        return;
      }
      try {
        const changed = event.payload;
        if (
          !changed ||
          samePath(changed, current) ||
          isMarkdownName(changed)
        ) {
          const file = await readMarkdown(current);
          setContent(file.content);
          setEncoding(file.encoding.toUpperCase());
          applyMarkdown(file.content, true);
          await watchMarkdown(file.path, collectRelatedHrefs(file.content));
          const stamp = formatClock(new Date());
          setReloadLabel(tFill(language, "reloadedAt", { time: stamp }));
          setReloadFresh(true);
          window.setTimeout(() => setReloadFresh(false), 3000);
          return;
        }
        applyMarkdown(contentRef.current, true);
      } catch (err) {
        pushToast("error", typeof err === "string" ? err : t(language, "openFailed"));
      }
    });
    return () => {
      void unlistenPromise.then((unlisten) => unlisten());
    };
  }, [applyMarkdown, language, pushToast]);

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
        void openPath(files[0], { target: "current" });
      }
    });
    return () => {
      void unlistenPromise.then((unlisten) => unlisten());
    };
  }, [language, openPath, pushToast]);

  const jumpToHeading = useCallback((item: OutlineItem, flash = true) => {
    if (settingsRef.current.viewMode === "source") {
      sourceRef.current?.scrollToLine(item.line);
      setActiveOutlineId(item.id);
      return;
    }
    const node = previewRef.current?.querySelector(`#${cssEscape(item.id)}`) as HTMLElement | null;
    node?.scrollIntoView({ block: "start" });
    if (flash) {
      flashHeading(node);
    }
    setActiveOutlineId(item.id);
  }, []);

  const currentHeadingLine = () => {
    const current = outlineRefState.current.find((item) => item.id === activeOutlineId);
    return current?.line ?? 1;
  };

  const switchViewMode = (viewMode: ViewMode) => {
    if (viewMode === "source") {
      pendingViewRef.current = { scrollTop: previewRef.current?.scrollTop ?? 0 };
    }
    void persist({ ...settingsRef.current, viewMode });
    if (viewMode === "source") {
      window.setTimeout(() => {
        sourceRef.current?.scrollToLine(currentHeadingLine());
        if (findOpenRef.current) {
          runFind(0);
        }
      }, 40);
    } else if (pendingViewRef.current?.scrollTop != null) {
      const line = sourceRef.current?.getTopLine() ?? 1;
      const heading = [...outlineRefState.current].reverse().find((item) => item.line <= line);
      pendingViewRef.current = heading ? { hash: heading.id } : pendingViewRef.current;
    }
  };

  const persistWindow = useCallback(async () => {
    const win = appWindow();
    if (!win) {
      return;
    }
    const maximized = await win.isMaximized();
    const factor = await win.scaleFactor();
    if (maximized) {
      await persist({
        ...settingsRef.current,
        window: {
          ...(settingsRef.current.window ?? { width: 1200, height: 800 }),
          maximized: true,
        },
      });
      return;
    }
    const size = await win.innerSize();
    const position = await win.outerPosition();
    await persist({
      ...settingsRef.current,
      window: {
        width: size.width / factor,
        height: size.height / factor,
        x: position.x / factor,
        y: position.y / factor,
        maximized: false,
      },
    });
  }, [persist]);

  const pickFile = async () => {
    const selected = await open({
      multiple: false,
      filters: [{ name: "Markdown", extensions: ["md", "markdown"] }],
    });
    if (typeof selected === "string") {
      await openPath(selected, { target: "current" });
    }
  };

  const refresh = async () => {
    if (!path) {
      return;
    }
    await openPath(path, {
      pushHistory: false,
      restoreScroll: previewRef.current?.scrollTop ?? 0,
      target: "current",
    });
  };

  const goHistory = async (delta: number) => {
    const nextIndex = historyIndex + delta;
    if (nextIndex < 0 || nextIndex >= history.length) {
      return;
    }
    const currentScroll = currentScrollTop();
    setHistory((prev) =>
      prev.map((entry, index) =>
        index === historyIndex ? { ...entry, scrollTop: currentScroll } : entry,
      ),
    );
    const target = history[nextIndex];
    setHistoryIndex(nextIndex);
    await openPath(target.path, {
      hash: target.hash,
      pushHistory: false,
      restoreScroll: target.scrollTop,
      target: "current",
    });
  };

  const persistTabs = async (nextTabs: TabEntry[], lastFile?: string | null) => {
    setTabs(nextTabs);
    await persist({
      ...settingsRef.current,
      openTabs: nextTabs.map((tab) => tab.path),
      lastFile: lastFile === undefined ? settingsRef.current.lastFile : lastFile,
    });
  };

  const closeTab = async (tabPath: string) => {
    closedTabsRef.current = [tabPath, ...closedTabsRef.current.filter((item) => item !== tabPath)].slice(0, 12);
    const nextTabs = tabsRef.current.filter((tab) => !samePath(tab.path, tabPath));
    await persistTabs(nextTabs, path === tabPath ? nextTabs[nextTabs.length - 1]?.path ?? null : undefined);
    if (!path || !samePath(path, tabPath)) {
      return;
    }
    const fallback = nextTabs[nextTabs.length - 1];
    if (fallback) {
      await openPath(fallback.path, { pushHistory: true, target: "current" });
      return;
    }
    setPath(null);
    setContent("");
    setHtml("");
    setOutline([]);
    setEncoding("UTF-8");
    await updateTitle(null);
    await unwatchMarkdown();
    await refreshRecentExists(settingsRef.current.recentFiles);
  };

  const closeOtherTabs = async (tabPath: string) => {
    const keep = tabsRef.current.filter((tab) => samePath(tab.path, tabPath));
    await persistTabs(keep, tabPath);
    if (!path || !samePath(path, tabPath)) {
      await openPath(tabPath, { target: "current" });
    }
  };

  const closeTabsToRight = async (tabPath: string) => {
    const index = tabsRef.current.findIndex((tab) => samePath(tab.path, tabPath));
    const nextTabs = tabsRef.current.slice(0, index + 1);
    await persistTabs(nextTabs);
    if (path && !nextTabs.some((tab) => samePath(tab.path, path))) {
      await openPath(tabPath, { target: "current" });
    }
  };

  const cycleTab = async (delta: number) => {
    if (tabsRef.current.length === 0 || !pathRef.current) {
      return;
    }
    const index = tabsRef.current.findIndex((tab) => samePath(tab.path, pathRef.current ?? ""));
    const next = tabsRef.current[(index + delta + tabsRef.current.length) % tabsRef.current.length];
    if (next) {
      await openPath(next.path, { target: "current" });
    }
  };

  const reopenClosedTab = async () => {
    const next = closedTabsRef.current.shift();
    if (next) {
      await openPath(next, { target: "new" });
    }
  };

  const changeFontScale = (value: number) => {
    const heading = outlineRefState.current.find((item) => item.id === activeOutlineId);
    void persist({ ...settingsRef.current, fontScale: clampFontScale(value) });
    window.requestAnimationFrame(() => {
      if (heading) {
        jumpToHeading(heading, false);
      }
    });
  };

  const pushAnchorHistory = (hash: string) => {
    const current = pathRef.current;
    if (!current) {
      return;
    }
    const currentScroll = currentScrollTop();
    setHistory((prev) => {
      const trimmed = prev.slice(0, historyIndexRef.current + 1);
      if (trimmed.length > 0) {
        trimmed[trimmed.length - 1] = { ...trimmed[trimmed.length - 1], scrollTop: currentScroll };
      }
      const nextHistory = [...trimmed, { path: current, hash, scrollTop: 0 }];
      setHistoryIndex(nextHistory.length - 1);
      return nextHistory;
    });
  };

  const openHref = async (href: string, target: "current" | "new") => {
    if (!path) {
      return;
    }
    if (href.startsWith("#")) {
      const id = decodeURIComponent(href.slice(1));
      pushAnchorHistory(id);
      const heading = outlineRefState.current.find((item) => item.id === id);
      if (heading) {
        jumpToHeading(heading);
      } else {
        const node = previewRef.current?.querySelector(`#${cssEscape(id)}`) as HTMLElement | null;
        node?.scrollIntoView({ block: "start" });
        flashHeading(node);
      }
      return;
    }
    try {
      if (/^(https?:|mailto:)/i.test(href)) {
        await openExternal(href);
        return;
      }
      const resolved = await resolveLink(path, href);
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
        await openPath(resolved.path, {
          hash: resolved.hash ? decodeURIComponent(resolved.hash) : resolved.hash,
          target,
        });
        return;
      }
      await openExternal(resolved.path);
    } catch (err) {
      pushToast("error", typeof err === "string" ? err : t(language, "openFailed"));
    }
  };

  const onPreviewClick = async (event: React.MouseEvent<HTMLDivElement>) => {
    const copyButton = (event.target as HTMLElement).closest("[data-copy]") as HTMLButtonElement | null;
    if (copyButton) {
      event.preventDefault();
      const pre = copyButton.closest(".code-block")?.querySelector("pre");
      try {
        await navigator.clipboard.writeText(pre?.textContent ?? "");
        copyButton.textContent = t(language, "copiedShort");
        window.setTimeout(() => {
          copyButton.textContent = t(language, "copy");
        }, 1500);
      } catch {
        pushToast("error", t(language, "copyFailed"));
      }
      return;
    }
    const anchor = (event.target as HTMLElement).closest("a");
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
        switchViewMode(settingsRef.current.viewMode === "preview" ? "source" : "preview");
      } else if (event.ctrlKey && key === "w") {
        event.preventDefault();
        if (pathRef.current) {
          void closeTab(pathRef.current);
        }
      } else if (event.ctrlKey && event.key === "Tab") {
        event.preventDefault();
        void cycleTab(event.shiftKey ? -1 : 1);
      } else if (event.ctrlKey && event.shiftKey && key === "t") {
        event.preventDefault();
        void reopenClosedTab();
      } else if (event.altKey && event.key === "ArrowLeft") {
        event.preventDefault();
        void goHistory(-1);
      } else if (event.altKey && event.key === "ArrowRight") {
        event.preventDefault();
        void goHistory(1);
      } else if (event.key === "F5") {
        event.preventDefault();
        void refresh();
      } else if (event.key === "F1" || (event.key === "?" && !isTypingTarget(event.target))) {
        event.preventDefault();
        setShortcutsOpen(true);
      }
    };
    const onWheel = (event: WheelEvent) => {
      if (!event.ctrlKey) {
        return;
      }
      event.preventDefault();
      const delta = event.deltaY > 0 ? -0.1 : 0.1;
      changeFontScale(settingsRef.current.fontScale + delta);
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
        void unwatchMarkdown();
      };
    }
    const unlistenResize = win.onResized(() => {
      void persistWindow();
    });
    const unlistenMove = win.onMoved(() => {
      void persistWindow();
    });
    return () => {
      void unlistenResize.then((unlisten) => unlisten());
      void unlistenMove.then((unlisten) => unlisten());
      void unwatchMarkdown();
    };
  }, [persistWindow]);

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
  }, [findOpen, findQuery, previewEpoch, settings.viewMode, settings.findCaseSensitive, settings.findWholeWord, runFind]);

  const updateProgressAndSpy = useCallback(() => {
    if (settingsRef.current.viewMode === "source") {
      setProgress(sourceRef.current?.getScrollProgress() ?? 0);
      const line = sourceRef.current?.getTopLine() ?? 1;
      const heading = [...outlineRefState.current].reverse().find((item) => item.line <= line);
      if (heading) {
        setActiveOutlineId(heading.id);
      }
      updateFindMarks();
      return;
    }
    const root = previewRef.current;
    if (!root) {
      return;
    }
    const max = root.scrollHeight - root.clientHeight;
    setProgress(max <= 0 ? 0 : root.scrollTop / max);
    const headings = outlineRefState.current
      .map((item) => {
        const node = root.querySelector(`#${cssEscape(item.id)}`) as HTMLElement | null;
        return node ? { id: item.id, top: node.getBoundingClientRect().top } : null;
      })
      .filter((item): item is { id: string; top: number } => item !== null);
    const visible = headings.filter((item) => item.top <= 120);
    const current = visible[visible.length - 1] ?? headings[0];
    if (current) {
      setActiveOutlineId(current.id);
    }
    updateFindMarks();
  }, [updateFindMarks]);

  useEffect(() => {
    if (settings.viewMode !== "preview") {
      updateProgressAndSpy();
      return;
    }
    const root = previewRef.current;
    if (!root) {
      return;
    }
    updateProgressAndSpy();
    root.addEventListener("scroll", updateProgressAndSpy, { passive: true });
    return () => root.removeEventListener("scroll", updateProgressAndSpy);
  }, [outline, previewEpoch, settings.viewMode, html, updateProgressAndSpy]);

  useEffect(() => {
    if (!activeOutlineId) {
      return;
    }
    outlineRef.current
      ?.querySelector(`[data-outline-id="${cssEscape(activeOutlineId)}"]`)
      ?.scrollIntoView({ block: "nearest" });
  }, [activeOutlineId]);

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
    const hidden = new Set<string>();
    let skipLevel: number | null = null;
    return outlineSource.filter((item) => {
      if (skipLevel !== null && item.level > skipLevel) {
        hidden.add(item.id);
        return false;
      }
      skipLevel = collapsedIds.has(item.id) ? item.level : null;
      return !hidden.has(item.id);
    });
  }, [collapsedIds, outlineSource]);

  const filteredSiblings = useMemo(() => {
    const needle = fileFilter.trim().toLowerCase();
    return siblings.filter(
      (item) =>
        (path && samePath(item.path, path)) || !needle || item.name.toLowerCase().includes(needle),
    );
  }, [fileFilter, path, siblings]);

  const statsLabel = useMemo(
    () => formatReadingStats(language, readingStats(content)),
    [content, language],
  );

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

  if (!ready) {
    return <div className="app-shell" />;
  }

  return (
    <div className={`app-shell ${dragging ? "dragging" : ""}`}>
      <header className="toolbar">
        <div className="toolbar-left">
          <button
            className="icon-btn"
            title={t(language, "outline")}
            aria-pressed={!settings.outlineCollapsed}
            onClick={() =>
              void persist({ ...settings, outlineCollapsed: !settings.outlineCollapsed })
            }
          >
            <Icon name="outline" />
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
            disabled={historyIndex < 0 || historyIndex >= history.length - 1}
          >
            <Icon name="forward" />
          </button>
        </div>
        <div
          className="tab-strip"
          ref={tabStripRef}
          onWheel={(event) => {
            if (event.deltaY !== 0) {
              event.currentTarget.scrollLeft += event.deltaY;
            }
          }}
        >
          {tabs.length === 0 && <div className="tab-placeholder">{t(language, "appName")}</div>}
          {tabs.map((tab) => (
            <button
              key={tab.path}
              className={`tab ${path && samePath(tab.path, path) ? "active" : ""}`}
              title={tab.path}
              onClick={() => void openPath(tab.path, { target: "current" })}
              onMouseDown={(event) => {
                if (event.button === 1) {
                  event.preventDefault();
                  void closeTab(tab.path);
                }
              }}
              onContextMenu={(event) => {
                event.preventDefault();
                event.stopPropagation();
                setContextMenu({
                  x: event.clientX,
                  y: event.clientY,
                  items: [
                    { id: "close", label: t(language, "close"), onClick: () => void closeTab(tab.path) },
                    {
                      id: "closeOthers",
                      label: t(language, "closeOthers"),
                      onClick: () => void closeOtherTabs(tab.path),
                    },
                    {
                      id: "closeRight",
                      label: t(language, "closeRight"),
                      onClick: () => void closeTabsToRight(tab.path),
                    },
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
              <span>{tab.title}</span>
              <span
                className="tab-close"
                title={t(language, "closeTab")}
                onClick={(event) => {
                  event.stopPropagation();
                  void closeTab(tab.path);
                }}
              >
                ×
              </span>
            </button>
          ))}
        </div>
        <div className="toolbar-right">
          <div className="view-switch">
            <button
              className={settings.viewMode === "preview" ? "active" : ""}
              disabled={!path}
              onClick={() => switchViewMode("preview")}
            >
              {t(language, "preview")}
            </button>
            <button
              className={settings.viewMode === "source" ? "active" : ""}
              disabled={!path}
              title={shortcutHint(language, "toggleView", "source")}
              onClick={() => switchViewMode("source")}
            >
              {t(language, "source")}
            </button>
          </div>
          <button
            className="icon-btn"
            title={shortcutHint(language, "find")}
            onClick={openFind}
            disabled={!path}
          >
            <Icon name="search" />
          </button>
          <button
            className="icon-btn"
            title={themeTooltip}
            onClick={() => void persist({ ...settings, theme: nextTheme(settings.theme) })}
          >
            <Icon
              name={
                settings.theme === "light"
                  ? "theme-light"
                  : settings.theme === "dark"
                    ? "theme-dark"
                    : "theme-system"
              }
            />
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
                                  ...settingsRef.current,
                                  recentFiles: settingsRef.current.recentFiles.filter((file) => file !== item),
                                });
                              },
                            },
                          ]);
                          return;
                        }
                        void openPath(item, { target: "current" });
                      }}
                    >
                      {fileName(item)}
                      <small>{dirName(item)}</small>
                    </button>
                  );
                })}
                {settings.recentFiles.length > 0 && (
                  <button
                    className="menu-item"
                    onClick={() => {
                      setMenu(null);
                      void persist({ ...settings, recentFiles: [] });
                    }}
                  >
                    {t(language, "clearRecent")}
                  </button>
                )}
              </div>
            )}
          </div>
          <div className="menu-wrap" onClick={(event) => event.stopPropagation()}>
            <button
              className="icon-btn"
              title={t(language, "settings")}
              onClick={() => setMenu(menu === "settings" ? null : "settings")}
            >
              <Icon name="settings" />
            </button>
            {menu === "settings" && (
              <div className="menu-panel settings-panel">
                <label>
                  {t(language, "theme")}
                  <select
                    value={settings.theme}
                    onChange={(event) =>
                      void persist({ ...settings, theme: event.target.value as ThemePreference })
                    }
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
                      void persist({
                        ...settings,
                        language: event.target.value as LanguagePreference,
                      })
                    }
                  >
                    <option value="system">{t(language, "languageSystem")}</option>
                    <option value="zh">{t(language, "languageZh")}</option>
                    <option value="en">{t(language, "languageEn")}</option>
                  </select>
                </label>
                <label>
                  {t(language, "readingWidth")}
                  <div className="width-row">
                    {(["narrow", "standard", "wide"] as ReadingWidth[]).map((width) => (
                      <button
                        key={width}
                        type="button"
                        className={settings.readingWidth === width ? "active" : ""}
                        onClick={() => void persist({ ...settings, readingWidth: width })}
                      >
                        {t(
                          language,
                          width === "narrow" ? "widthNarrow" : width === "wide" ? "widthWide" : "widthStandard",
                        )}
                      </button>
                    ))}
                  </div>
                </label>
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
                <label className="menu-check">
                  <input
                    type="checkbox"
                    checked={settings.invertFigures}
                    onChange={(event) =>
                      void persist({ ...settings, invertFigures: event.target.checked })
                    }
                  />
                  {t(language, "invertFigures")}
                </label>
                <label className="menu-check">
                  <input
                    type="checkbox"
                    checked={settings.figureFit}
                    onChange={(event) => {
                      const figureFit = event.target.checked;
                      void persist({ ...settings, figureFit });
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
          onToggleCase={() =>
            void persist({ ...settings, findCaseSensitive: !settings.findCaseSensitive })
          }
          onToggleWord={() => void persist({ ...settings, findWholeWord: !settings.findWholeWord })}
          onNext={() => runFind(1)}
          onPrev={() => runFind(-1)}
          onClose={closeFind}
        />
      )}

      <div className="workspace">
        {!settings.outlineCollapsed && (
          <>
            <aside
              className="outline"
              ref={outlineRef}
              style={{ width: clampOutlineWidth(settings.outlineWidth) }}
            >
              {docTitle && settings.sidebarMode === "outline" && (
                <button
                  className="outline-doc-title"
                  title={docTitle.text}
                  onClick={() => {
                    if (settings.viewMode === "source") {
                      sourceRef.current?.scrollToLine(1);
                    } else if (previewRef.current) {
                      previewRef.current.scrollTop = 0;
                    }
                  }}
                >
                  {docTitle.text}
                </button>
              )}
              <div className="sidebar-tabs">
                {(["outline", "files"] as SidebarMode[]).map((mode) => (
                  <button
                    key={mode}
                    className={settings.sidebarMode === mode ? "active" : ""}
                    onClick={() => void persist({ ...settings, sidebarMode: mode })}
                  >
                    {t(language, mode)}
                  </button>
                ))}
              </div>
              {settings.sidebarMode === "files" ? (
                <>
                  <input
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
                  {filteredSiblings.length === 0 ? (
                    <p className="sidebar-empty">
                      {siblings.length === 0 ? t(language, "noFiles") : t(language, "noMatchFiles")}
                    </p>
                  ) : (
                    filteredSiblings.map((item) => (
                      <button
                        key={item.path}
                        className={`outline-item file-item ${path && samePath(item.path, path) ? "active" : ""}`}
                        title={item.path}
                        onClick={(event) =>
                          void openPath(item.path, {
                            target: event.ctrlKey || event.metaKey ? "new" : "current",
                          })
                        }
                        onAuxClick={(event) => {
                          if (event.button === 1) {
                            event.preventDefault();
                            void openPath(item.path, { target: "new" });
                          }
                        }}
                      >
                        <span>{highlightName(item.name, fileFilter.trim())}</span>
                      </button>
                    ))
                  )}
                </>
              ) : (
                visibleOutline.map((item) => {
                  const itemIndex = outline.findIndex((entry) => entry.id === item.id);
                  const hasChildren = (outline[itemIndex + 1]?.level ?? 0) > item.level;
                  return (
                    <div key={item.id} className={`outline-row level-${item.level}`}>
                      {hasChildren ? (
                        <button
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
                        className={`outline-item level-${item.level} ${activeOutlineId === item.id ? "active" : ""}`}
                        title={item.text}
                        onClick={() => jumpToHeading(item)}
                      >
                        <span>{item.text}</span>
                      </button>
                    </div>
                  );
                })
              )}
            </aside>
            <div
              className="outline-resizer"
              onMouseDown={(event) => {
                event.preventDefault();
                const startX = event.clientX;
                const startWidth = settingsRef.current.outlineWidth;
                const onMove = (moveEvent: MouseEvent) => {
                  const width = clampOutlineWidth(startWidth + moveEvent.clientX - startX);
                  const next = { ...settingsRef.current, outlineWidth: width };
                  settingsRef.current = next;
                  setSettings(next);
                };
                const onUp = () => {
                  window.removeEventListener("mousemove", onMove);
                  window.removeEventListener("mouseup", onUp);
                  void persist({ ...settingsRef.current });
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
                    {settings.recentFiles.slice(0, 8).map((item) => {
                      const missing = recentExists[item] === false;
                      return (
                        <button
                          key={item}
                          className={`recent-row ${missing ? "missing" : ""}`}
                          onClick={() => {
                            if (missing) {
                              pushToast("error", t(language, "fileMissing"), [
                                {
                                  label: t(language, "removeRecent"),
                                  onClick: () => {
                                    void persist({
                                      ...settingsRef.current,
                                      recentFiles: settingsRef.current.recentFiles.filter((file) => file !== item),
                                    });
                                  },
                                },
                              ]);
                              return;
                            }
                            void openPath(item, { target: "current" });
                          }}
                        >
                          <span>
                            {fileName(item)}
                            <small>{dirName(item)}</small>
                          </span>
                        </button>
                      );
                    })}
                  </div>
                )}
                <div className="empty-shortcuts">
                  <h2>{t(language, "emptyShortcuts")}</h2>
                  <div className="shortcut-row">
                    <span>{t(language, "open")}</span>
                    <kbd>Ctrl+O</kbd>
                  </div>
                  <div className="shortcut-row">
                    <span>{t(language, "quickOpen")}</span>
                    <kbd>Ctrl+P</kbd>
                  </div>
                  <div className="shortcut-row">
                    <span>{t(language, "find")}</span>
                    <kbd>Ctrl+F</kbd>
                  </div>
                  <div className="shortcut-row">
                    <span>{t(language, "shortcuts")}</span>
                    <kbd>F1</kbd>
                  </div>
                </div>
              </div>
            </div>
          ) : settings.viewMode === "source" ? (
            <SourceView
              ref={sourceRef}
              content={content}
              theme={theme}
              onScroll={updateProgressAndSpy}
            />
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
                <i
                  key={`${mark.ratio}-${index}`}
                  className={mark.current ? "current" : ""}
                  style={{ top: `${mark.ratio * 100}%` }}
                />
              ))}
            </div>
          )}
        </main>
      </div>

      <StatusBar
        language={language}
        path={path}
        encoding={encoding}
        statsLabel={statsLabel}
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
        <Lightbox payload={lightbox} language={language} onClose={() => setLightbox(null)} />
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
            void openPath(item.id, { target: openNew ? "new" : "current" });
          }}
        />
      )}

      {shortcutsOpen && <ShortcutsDialog language={language} onClose={() => setShortcutsOpen(false)} />}

      {contextMenu && (
        <ContextMenu
          x={contextMenu.x}
          y={contextMenu.y}
          items={contextMenu.items}
          onClose={() => setContextMenu(null)}
        />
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
