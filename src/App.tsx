import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { listen } from "@tauri-apps/api/event";
import { getCurrentWebview } from "@tauri-apps/api/webview";
import { LogicalSize } from "@tauri-apps/api/dpi";
import { getCurrentWindow } from "@tauri-apps/api/window";
import { open } from "@tauri-apps/plugin-dialog";
import DOMPurify from "dompurify";
import {
  getStartupFile,
  listMarkdownSiblings,
  loadSettings,
  openExternal,
  readMarkdown,
  resolveLink,
  saveSettings,
  unwatchMarkdown,
  watchMarkdown,
} from "./api";
import { Icon } from "./components/Icons";
import { Lightbox } from "./components/Lightbox";
import { SourceView, type SourceViewHandle } from "./components/SourceView";
import {
  loadPreviewImages,
  prepareMermaid,
  renderMermaidDiagrams,
  renderPlantumlDiagrams,
} from "./diagrams";
import { enhanceFigures } from "./figures";
import { applyFind, clearFindMarks } from "./find";
import { resolveLanguage, t, tCount } from "./i18n";
import { collectRelatedHrefs, renderMarkdown } from "./markdown";
import type {
  HistoryEntry,
  LanguagePreference,
  LightboxPayload,
  OutlineItem,
  ResolvedTheme,
  Settings,
  SidebarMode,
  SiblingFile,
  TabEntry,
  ThemePreference,
  ViewMode,
} from "./types";
import "./App.css";
import githubCss from "highlight.js/styles/github.css?url";
import githubDarkCss from "highlight.js/styles/github-dark.css?url";

const DEFAULT_SETTINGS: Settings = {
  lastFile: null,
  theme: "system",
  language: "system",
  zoom: 1,
  outlineCollapsed: false,
  outlineWidth: 248,
  sidebarMode: "outline",
  invertFigures: false,
  viewMode: "preview",
  recentFiles: [],
  openTabs: [],
  window: null,
};

function fileName(path: string) {
  return path.split(/[/\\]/).pop() || path;
}

function isMarkdownName(path: string) {
  return /\.(md|markdown)$/i.test(path);
}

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
    root.querySelector(`#${cssEscape(hash)}`)?.scrollIntoView({ block: "start" });
  } else if (typeof pending.scrollTop === "number") {
    root.scrollTop = pending.scrollTop;
  }
}

function clampOutlineWidth(value: number) {
  return Math.min(420, Math.max(180, Math.round(value)));
}

export default function App() {
  const previewRef = useRef<HTMLDivElement | null>(null);
  const sourceRef = useRef<SourceViewHandle | null>(null);
  const outlineRef = useRef<HTMLElement | null>(null);
  const pendingViewRef = useRef<{ hash?: string | null; scrollTop?: number } | null>(null);
  const enhanceGenerationRef = useRef(0);
  const [settings, setSettings] = useState<Settings>(DEFAULT_SETTINGS);
  const [ready, setReady] = useState(false);
  const [path, setPath] = useState<string | null>(null);
  const [content, setContent] = useState("");
  const [html, setHtml] = useState("");
  const [outline, setOutline] = useState<OutlineItem[]>([]);
  const [error, setError] = useState<string | null>(null);
  const [dragging, setDragging] = useState(false);
  const [findOpen, setFindOpen] = useState(false);
  const [findQuery, setFindQuery] = useState("");
  const [findIndex, setFindIndex] = useState(0);
  const [findStats, setFindStats] = useState({ current: 0, total: 0 });
  const [history, setHistory] = useState<HistoryEntry[]>([]);
  const [historyIndex, setHistoryIndex] = useState(-1);
  const [previewEpoch, setPreviewEpoch] = useState(0);
  const [tabs, setTabs] = useState<TabEntry[]>([]);
  const [siblings, setSiblings] = useState<SiblingFile[]>([]);
  const [activeOutlineId, setActiveOutlineId] = useState<string | null>(null);
  const [collapsedIds, setCollapsedIds] = useState<Set<string>>(new Set());
  const [menu, setMenu] = useState<"recent" | "settings" | null>(null);
  const [lightbox, setLightbox] = useState<LightboxPayload | null>(null);
  const historyIndexRef = useRef(-1);
  const pathRef = useRef<string | null>(null);
  const settingsRef = useRef(settings);
  const contentRef = useRef(content);
  const findQueryRef = useRef(findQuery);
  const findIndexRef = useRef(findIndex);
  const outlineRefState = useRef(outline);

  const language = resolveLanguage(settings.language);
  const theme: ResolvedTheme =
    settings.theme === "system" ? systemTheme() : settings.theme;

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

  const persist = useCallback(async (next: Settings) => {
    setSettings(next);
    try {
      await saveSettings(next);
    } catch {
      // Keep UI usable even if settings cannot be written.
    }
  }, []);

  const updateTitle = useCallback(async (filePath: string | null) => {
    const title = filePath ? `${fileName(filePath)} - Markdown Viewer` : "Markdown Viewer";
    await getCurrentWindow().setTitle(title);
  }, []);

  const applyMarkdown = useCallback((source: string, preserveScroll: boolean) => {
    const previousScroll = previewRef.current?.scrollTop ?? 0;
    const rendered = renderMarkdown(source);
    if (preserveScroll && !pendingViewRef.current?.hash) {
      pendingViewRef.current = { scrollTop: previousScroll };
    }
    setHtml(
      DOMPurify.sanitize(rendered.html, {
        ADD_ATTR: ["id", "checked", "disabled", "data-diagram-type"],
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

  const openPath = useCallback(
    async (
      nextPath: string,
      options?: { hash?: string | null; pushHistory?: boolean; restoreScroll?: number },
    ) => {
      try {
        const file = await readMarkdown(nextPath);
        const currentScroll = previewRef.current?.scrollTop ?? 0;
        pendingViewRef.current = {
          hash: options?.hash,
          scrollTop: options?.restoreScroll ?? (options?.hash ? undefined : 0),
        };
        setError(null);
        setPath(file.path);
        setContent(file.content);
        applyMarkdown(file.content, false);
        await watchMarkdown(file.path, collectRelatedHrefs(file.content));
        await updateTitle(file.path);
        await refreshSiblings(file.path);

        setTabs((prev) => {
          if (prev.some((tab) => tab.path === file.path)) {
            return prev;
          }
          return [...prev, { path: file.path, title: fileName(file.path) }];
        });

        const nextRecent = [
          file.path,
          ...settingsRef.current.recentFiles.filter((item) => item !== file.path),
        ].slice(0, 10);
        const nextTabs = settingsRef.current.openTabs.includes(file.path)
          ? settingsRef.current.openTabs
          : [...settingsRef.current.openTabs, file.path].slice(-12);
        await persist({
          ...settingsRef.current,
          lastFile: file.path,
          recentFiles: nextRecent,
          openTabs: nextTabs,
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
        setError(typeof err === "string" ? err : t(language, "openFailed"));
      }
    },
    [applyMarkdown, language, persist, refreshSiblings, updateTitle],
  );

  useEffect(() => {
    let cancelled = false;
    (async () => {
      const mermaidWarmup = prepareMermaid(systemTheme());
      const loaded = await loadSettings().catch(() => DEFAULT_SETTINGS);
      if (cancelled) {
        return;
      }
      const nextSettings = { ...DEFAULT_SETTINGS, ...loaded };
      setSettings(nextSettings);
      if (loaded.window) {
        const win = getCurrentWindow();
        await win.setSize(new LogicalSize(loaded.window.width, loaded.window.height));
      }
      const resolvedTheme: ResolvedTheme =
        nextSettings.theme === "system" ? systemTheme() : nextSettings.theme;
      await Promise.all([mermaidWarmup, prepareMermaid(resolvedTheme)]);
      if (cancelled) {
        return;
      }
      setReady(true);
      const startup = await getStartupFile();
      const initial = startup || loaded.lastFile;
      if (nextSettings.openTabs.length > 0) {
        setTabs(nextSettings.openTabs.map((item) => ({ path: item, title: fileName(item) })));
      }
      if (initial) {
        await openPath(initial, { pushHistory: true, restoreScroll: 0 });
      } else {
        await updateTitle(null);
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
    let link = document.getElementById("hljs-theme") as HTMLLinkElement | null;
    if (!link) {
      link = document.createElement("link");
      link.id = "hljs-theme";
      link.rel = "stylesheet";
      document.head.appendChild(link);
    }
    link.href = theme === "dark" ? githubDarkCss : githubCss;
    void prepareMermaid(theme);
  }, [theme, language]);

  const runFind = useCallback((direction: 1 | -1 | 0 = 0) => {
    const root = previewRef.current;
    if (!root || settingsRef.current.viewMode !== "preview") {
      return;
    }
    const nextIndex = direction === 0 ? findIndexRef.current : findIndexRef.current + direction;
    const result = applyFind(root, findQueryRef.current, nextIndex);
    setFindIndex(result.total === 0 ? 0 : result.current - 1);
    setFindStats({ current: result.current, total: result.total });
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
      await enhanceFigures(root, path, language, isCurrent, setLightbox);
      if (cancelled || !isCurrent()) {
        return;
      }
      applyPendingView(root, pendingViewRef.current);
      pendingViewRef.current = null;
      if (findQueryRef.current) {
        runFind(0);
      }
    })();

    return () => {
      cancelled = true;
    };
  }, [ready, previewEpoch, html, path, settings.viewMode, language, theme, runFind]);

  useEffect(() => {
    const unlistenPromise = listen<string>("markdown-changed", async (event) => {
      const current = pathRef.current;
      if (!current) {
        return;
      }
      try {
        const changed = event.payload;
        if (!changed || changed.replace(/\\/g, "/").toLowerCase() === current.replace(/\\/g, "/").toLowerCase() || isMarkdownName(changed)) {
          const file = await readMarkdown(current);
          setContent(file.content);
          applyMarkdown(file.content, true);
          await watchMarkdown(file.path, collectRelatedHrefs(file.content));
          return;
        }
        applyMarkdown(contentRef.current, true);
      } catch (err) {
        setError(typeof err === "string" ? err : t(language, "openFailed"));
      }
    });
    return () => {
      void unlistenPromise.then((unlisten) => unlisten());
    };
  }, [applyMarkdown, language]);

  useEffect(() => {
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
          setError(t(language, files.length === 1 ? "unsupported" : "dropReject"));
          return;
        }
        void openPath(files[0]);
      }
    });
    return () => {
      void unlistenPromise.then((unlisten) => unlisten());
    };
  }, [language, openPath]);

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
      window.setTimeout(() => sourceRef.current?.scrollToLine(currentHeadingLine()), 40);
    } else if (pendingViewRef.current?.scrollTop != null) {
      const line = sourceRef.current?.getTopLine() ?? 1;
      const heading = [...outlineRefState.current].reverse().find((item) => item.line <= line);
      pendingViewRef.current = heading ? { hash: heading.id } : pendingViewRef.current;
    }
  };

  useEffect(() => {
    const onKey = (event: KeyboardEvent) => {
      const key = event.key.toLowerCase();
      if (event.ctrlKey && key === "o") {
        event.preventDefault();
        void pickFile();
      } else if (event.ctrlKey && key === "f") {
        event.preventDefault();
        setFindOpen(true);
      } else if (event.ctrlKey && (key === "=" || key === "+")) {
        event.preventDefault();
        void persist({ ...settingsRef.current, zoom: clampZoom(settingsRef.current.zoom + 0.1) });
      } else if (event.ctrlKey && key === "-") {
        event.preventDefault();
        void persist({ ...settingsRef.current, zoom: clampZoom(settingsRef.current.zoom - 0.1) });
      } else if (event.ctrlKey && key === "0") {
        event.preventDefault();
        void persist({ ...settingsRef.current, zoom: 1 });
      } else if (event.ctrlKey && key === "\\") {
        event.preventDefault();
        switchViewMode(settingsRef.current.viewMode === "preview" ? "source" : "preview");
      } else if (event.altKey && event.key === "ArrowLeft") {
        event.preventDefault();
        void goHistory(-1);
      } else if (event.altKey && event.key === "ArrowRight") {
        event.preventDefault();
        void goHistory(1);
      } else if (event.key === "F5") {
        event.preventDefault();
        void refresh();
      } else if (event.key === "Escape") {
        setFindOpen(false);
        setMenu(null);
        setLightbox(null);
        const root = previewRef.current;
        if (root) {
          clearFindMarks(root);
        }
      }
    };
    const onWheel = (event: WheelEvent) => {
      if (!event.ctrlKey) {
        return;
      }
      event.preventDefault();
      const delta = event.deltaY > 0 ? -0.08 : 0.08;
      void persist({
        ...settingsRef.current,
        zoom: clampZoom(settingsRef.current.zoom + delta),
      });
    };
    window.addEventListener("keydown", onKey);
    window.addEventListener("wheel", onWheel, { passive: false });
    return () => {
      window.removeEventListener("keydown", onKey);
      window.removeEventListener("wheel", onWheel);
    };
  });

  useEffect(() => {
    const win = getCurrentWindow();
    const unlistenPromise = win.onResized(async () => {
      const size = await win.innerSize();
      const factor = await win.scaleFactor();
      await persist({
        ...settingsRef.current,
        window: {
          width: size.width / factor,
          height: size.height / factor,
        },
      });
    });
    return () => {
      void unlistenPromise.then((unlisten) => unlisten());
      void unwatchMarkdown();
    };
  }, [persist]);

  useEffect(() => {
    if (!findOpen) {
      const root = previewRef.current;
      if (root) {
        clearFindMarks(root);
      }
      setFindStats({ current: 0, total: 0 });
      return;
    }
    runFind(0);
  }, [findOpen, findQuery, previewEpoch, runFind]);

  useEffect(() => {
    const root = previewRef.current;
    if (!root || settings.viewMode !== "preview") {
      return;
    }
    const updateSpy = () => {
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
    };
    updateSpy();
    root.addEventListener("scroll", updateSpy, { passive: true });
    return () => root.removeEventListener("scroll", updateSpy);
  }, [outline, previewEpoch, settings.viewMode, html]);

  useEffect(() => {
    if (!activeOutlineId) {
      return;
    }
    outlineRef.current
      ?.querySelector(`[data-outline-id="${cssEscape(activeOutlineId)}"]`)
      ?.scrollIntoView({ block: "nearest" });
  }, [activeOutlineId]);

  useEffect(() => {
    const closeMenu = () => setMenu(null);
    window.addEventListener("click", closeMenu);
    return () => window.removeEventListener("click", closeMenu);
  }, []);

  const pickFile = async () => {
    const selected = await open({
      multiple: false,
      filters: [{ name: "Markdown", extensions: ["md", "markdown"] }],
    });
    if (typeof selected === "string") {
      await openPath(selected);
    }
  };

  const refresh = async () => {
    if (!path) {
      return;
    }
    await openPath(path, {
      pushHistory: false,
      restoreScroll: previewRef.current?.scrollTop ?? 0,
    });
  };

  const goHistory = async (delta: number) => {
    const nextIndex = historyIndex + delta;
    if (nextIndex < 0 || nextIndex >= history.length) {
      return;
    }
    const currentScroll = previewRef.current?.scrollTop ?? 0;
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
    });
  };

  const closeTab = async (tabPath: string) => {
    const nextTabs = tabs.filter((tab) => tab.path !== tabPath);
    setTabs(nextTabs);
    await persist({
      ...settingsRef.current,
      openTabs: nextTabs.map((tab) => tab.path),
      lastFile: path === tabPath ? nextTabs[nextTabs.length - 1]?.path ?? null : settingsRef.current.lastFile,
    });
    if (path !== tabPath) {
      return;
    }
    const fallback = nextTabs[nextTabs.length - 1];
    if (fallback) {
      await openPath(fallback.path, { pushHistory: true });
      return;
    }
    setPath(null);
    setContent("");
    setHtml("");
    setOutline([]);
    await updateTitle(null);
    await unwatchMarkdown();
  };

  const onPreviewClick = async (event: React.MouseEvent<HTMLDivElement>) => {
    const anchor = (event.target as HTMLElement).closest("a");
    if (!anchor || !path) {
      return;
    }
    const href = anchor.getAttribute("href");
    if (!href) {
      return;
    }
    event.preventDefault();
    if (href.startsWith("#")) {
      const id = decodeURIComponent(href.slice(1));
      previewRef.current?.querySelector(`#${cssEscape(id)}`)?.scrollIntoView();
      return;
    }
    try {
      if (/^(https?:|mailto:)/i.test(href)) {
        await openExternal(href);
        return;
      }
      if (/^file:/i.test(href)) {
        const resolved = await resolveLink(path, href);
        if (!resolved.exists) {
          setError(t(language, "missingFile"));
          return;
        }
        if (resolved.isMarkdown) {
          await openPath(resolved.path, {
            hash: resolved.hash ? decodeURIComponent(resolved.hash) : resolved.hash,
          });
          return;
        }
        await openExternal(resolved.path);
        return;
      }
      const resolved = await resolveLink(path, href);
      if (!resolved.exists) {
        setError(t(language, "missingFile"));
        return;
      }
      if (resolved.isMarkdown) {
        await openPath(resolved.path, {
          hash: resolved.hash ? decodeURIComponent(resolved.hash) : resolved.hash,
        });
        return;
      }
      await openExternal(resolved.path);
    } catch (err) {
      setError(typeof err === "string" ? err : t(language, "openFailed"));
    }
  };

  const visibleOutline = useMemo(() => {
    const hidden = new Set<string>();
    let skipLevel: number | null = null;
    return outline.filter((item) => {
      if (skipLevel !== null && item.level > skipLevel) {
        hidden.add(item.id);
        return false;
      }
      skipLevel = collapsedIds.has(item.id) ? item.level : null;
      return !hidden.has(item.id);
    });
  }, [collapsedIds, outline]);

  const recentMenu = settings.recentFiles;

  if (!ready) {
    return <div className="app-shell" />;
  }

  return (
    <div className={`app-shell ${dragging ? "dragging" : ""}`}>
      <header className="toolbar">
        <div className="toolbar-left">
          <button
            className="icon-btn"
            title={`${t(language, "outline")}`}
            aria-pressed={!settings.outlineCollapsed}
            onClick={() =>
              void persist({ ...settings, outlineCollapsed: !settings.outlineCollapsed })
            }
          >
            <Icon name="outline" />
          </button>
          <button className="icon-btn" title={`${t(language, "open")} (Ctrl+O)`} onClick={() => void pickFile()}>
            <Icon name="open" />
          </button>
          <button
            className="icon-btn"
            title={`${t(language, "back")} (Alt+←)`}
            onClick={() => void goHistory(-1)}
            disabled={historyIndex <= 0}
          >
            <Icon name="back" />
          </button>
          <button
            className="icon-btn"
            title={`${t(language, "forward")} (Alt+→)`}
            onClick={() => void goHistory(1)}
            disabled={historyIndex < 0 || historyIndex >= history.length - 1}
          >
            <Icon name="forward" />
          </button>
          <button
            className="icon-btn"
            title={`${t(language, "refresh")} (F5)`}
            onClick={() => void refresh()}
            disabled={!path}
          >
            <Icon name="refresh" />
          </button>
          <button
            className="icon-btn"
            title={`${settings.viewMode === "preview" ? t(language, "source") : t(language, "preview")} (Ctrl+\\)`}
            onClick={() => switchViewMode(settings.viewMode === "preview" ? "source" : "preview")}
            disabled={!path}
          >
            <Icon name="source" />
          </button>
        </div>
        <div className="toolbar-right">
          <button
            className="icon-btn"
            title={`${t(language, "find")} (Ctrl+F)`}
            onClick={() => setFindOpen(true)}
            disabled={!path}
          >
            <Icon name="search" />
          </button>
          <button
            className="icon-btn"
            title={t(language, "theme")}
            onClick={() =>
              void persist({
                ...settings,
                theme: theme === "dark" ? "light" : "dark",
              })
            }
          >
            <Icon name="theme" />
          </button>
          <div className="menu-wrap" onClick={(event) => event.stopPropagation()}>
            <button
              className="icon-btn"
              title={t(language, "recent")}
              onClick={() => setMenu(menu === "recent" ? null : "recent")}
            >
              <Icon name="recent" />
            </button>
            {menu === "recent" && (
              <div className="menu-panel">
                {recentMenu.length === 0 && <div className="menu-empty">{t(language, "noRecent")}</div>}
                {recentMenu.map((item) => (
                  <button
                    key={item}
                    className="menu-item"
                    title={item}
                    onClick={() => {
                      setMenu(null);
                      void openPath(item);
                    }}
                  >
                    {fileName(item)}
                  </button>
                ))}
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
                <button
                  className="menu-item"
                  onClick={() => void persist({ ...settings, zoom: 1 })}
                >
                  {t(language, "zoomReset")} ({Math.round(settings.zoom * 100)}%)
                </button>
              </div>
            )}
          </div>
        </div>
      </header>

      {tabs.length > 0 && (
        <div className="tab-strip">
          {tabs.map((tab) => (
            <button
              key={tab.path}
              className={`tab ${tab.path === path ? "active" : ""}`}
              title={tab.path}
              onClick={() => void openPath(tab.path)}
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
      )}

      {findOpen && (
        <div className="find-overlay">
          <input
            autoFocus
            value={findQuery}
            placeholder={t(language, "findPlaceholder")}
            onChange={(event) => {
              setFindQuery(event.target.value);
              setFindIndex(0);
            }}
            onKeyDown={(event) => {
              if (event.key === "Enter") {
                runFind(event.shiftKey ? -1 : 1);
              }
            }}
          />
          <span className="find-count">{tCount(language, findStats.current, findStats.total)}</span>
          <button className="icon-btn" onClick={() => runFind(-1)} title={t(language, "findPrev")}>
            ↑
          </button>
          <button className="icon-btn" onClick={() => runFind(1)} title={t(language, "findNext")}>
            ↓
          </button>
          <button
            className="icon-btn"
            onClick={() => {
              setFindOpen(false);
              const root = previewRef.current;
              if (root) {
                clearFindMarks(root);
              }
            }}
            title={t(language, "close")}
          >
            <Icon name="close" />
          </button>
        </div>
      )}

      {error && (
        <div className="banner" onClick={() => setError(null)}>
          {error}
        </div>
      )}

      <div className="workspace">
        {!settings.outlineCollapsed && (
          <>
            <aside
              className="outline"
              ref={outlineRef}
              style={{ width: clampOutlineWidth(settings.outlineWidth) }}
            >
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
                siblings.length === 0 ? (
                  <p className="sidebar-empty">{t(language, "noFiles")}</p>
                ) : (
                  siblings.map((item) => (
                    <button
                      key={item.path}
                      className={`outline-item ${item.path === path ? "active" : ""}`}
                      title={item.path}
                      onClick={() => void openPath(item.path)}
                    >
                      <span>{item.name}</span>
                    </button>
                  ))
                )
              ) : (
                visibleOutline.map((item) => {
                  const itemIndex = outline.findIndex((entry) => entry.id === item.id);
                  const hasChildren = (outline[itemIndex + 1]?.level ?? 0) > item.level;
                  return (
                    <div key={item.id} className={`outline-row level-${item.level}`}>
                      {hasChildren ? (
                        <button
                          className="outline-fold"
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
                        onClick={() =>
                          previewRef.current?.querySelector(`#${cssEscape(item.id)}`)?.scrollIntoView()
                        }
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

        <main className="content" style={{ zoom: settings.zoom } as React.CSSProperties}>
          {!path ? (
            <div className="empty-state">
              <div className="empty-card">
                <h1>{t(language, "emptyTitle")}</h1>
                <p>{t(language, "emptyHint")}</p>
                <button onClick={() => void pickFile()}>{t(language, "open")}</button>
              </div>
            </div>
          ) : settings.viewMode === "source" ? (
            <SourceView ref={sourceRef} content={content} theme={theme} />
          ) : (
            <div
              ref={previewRef}
              className={`preview markdown-body ${settings.invertFigures ? "invert-figures" : ""}`}
              onClick={(event) => void onPreviewClick(event)}
              dangerouslySetInnerHTML={{ __html: html }}
            />
          )}
        </main>
      </div>

      {dragging && (
        <div className="drop-overlay">
          <div className="drop-card">{t(language, "dropHint")}</div>
        </div>
      )}

      {lightbox && (
        <Lightbox payload={lightbox} language={language} onClose={() => setLightbox(null)} />
      )}
    </div>
  );
}

function clampZoom(value: number) {
  return Math.min(2.5, Math.max(0.6, Number(value.toFixed(2))));
}

function cssEscape(value: string) {
  if (typeof CSS !== "undefined" && typeof CSS.escape === "function") {
    return CSS.escape(value);
  }
  return value.replace(/"/g, '\\"');
}
