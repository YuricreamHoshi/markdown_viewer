import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { listen } from "@tauri-apps/api/event";
import { getCurrentWebview } from "@tauri-apps/api/webview";
import { LogicalSize } from "@tauri-apps/api/dpi";
import { getCurrentWindow } from "@tauri-apps/api/window";
import { open } from "@tauri-apps/plugin-dialog";
import DOMPurify from "dompurify";
import mermaid from "mermaid";
import {
  checkPlantumlDeps,
  getStartupFile,
  loadSettings,
  openExternal,
  readImageDataUrl,
  readMarkdown,
  renderPlantuml,
  resolveLink,
  saveSettings,
  unwatchMarkdown,
  watchMarkdown,
} from "./api";
import { SourceView } from "./components/SourceView";
import { resolveLanguage, t } from "./i18n";
import { renderMarkdown } from "./markdown";
import type {
  HistoryEntry,
  LanguagePreference,
  OutlineItem,
  ResolvedTheme,
  Settings,
  ThemePreference,
  ViewMode,
} from "./types";
import "./App.css";
import "highlight.js/styles/github.css";

const DEFAULT_SETTINGS: Settings = {
  lastFile: null,
  theme: "system",
  language: "system",
  zoom: 1,
  outlineCollapsed: false,
  viewMode: "preview",
  recentFiles: [],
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

export default function App() {
  const previewRef = useRef<HTMLDivElement | null>(null);
  const pendingViewRef = useRef<{ hash?: string | null; scrollTop?: number } | null>(null);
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
  const [history, setHistory] = useState<HistoryEntry[]>([]);
  const [historyIndex, setHistoryIndex] = useState(-1);
  const [previewEpoch, setPreviewEpoch] = useState(0);
  const historyIndexRef = useRef(-1);
  const pathRef = useRef<string | null>(null);
  const settingsRef = useRef(settings);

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

  const renderPreview = useCallback(
    async (_filePath: string, source: string, preserveScroll: boolean) => {
      const previousScroll = previewRef.current?.scrollTop ?? 0;
      const rendered = renderMarkdown(source);
      if (preserveScroll && !pendingViewRef.current?.hash) {
        pendingViewRef.current = { scrollTop: previousScroll };
      }
      setHtml(DOMPurify.sanitize(rendered.html, { ADD_ATTR: ["id", "checked", "disabled"] }));
      setOutline(rendered.outline);
      setPreviewEpoch((value) => value + 1);
    },
    [language, theme],
  );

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
          scrollTop: options?.restoreScroll,
        };
        setError(null);
        setPath(file.path);
        setContent(file.content);
        await renderPreview(file.path, file.content, false);
        await watchMarkdown(file.path);
        await updateTitle(file.path);

        const nextRecent = [
          file.path,
          ...settingsRef.current.recentFiles.filter((item) => item !== file.path),
        ].slice(0, 10);
        await persist({
          ...settingsRef.current,
          lastFile: file.path,
          recentFiles: nextRecent,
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
    [language, persist, renderPreview, updateTitle],
  );

  useEffect(() => {
    let cancelled = false;
    (async () => {
      const loaded = await loadSettings().catch(() => DEFAULT_SETTINGS);
      if (cancelled) {
        return;
      }
      setSettings({ ...DEFAULT_SETTINGS, ...loaded });
      if (loaded.window) {
        const win = getCurrentWindow();
        await win.setSize(new LogicalSize(loaded.window.width, loaded.window.height));
      }
      const startup = await getStartupFile();
      const initial = startup || loaded.lastFile;
      if (initial) {
        await openPath(initial, { pushHistory: true, restoreScroll: 0 });
      } else {
        await updateTitle(null);
      }
      setReady(true);
    })();
    return () => {
      cancelled = true;
    };
    // Initial restore only.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  useEffect(() => {
    if (!path || settings.viewMode !== "preview" || !html) {
      return;
    }
    const root = previewRef.current;
    if (!root) {
      return;
    }
    let cancelled = false;
    (async () => {
      await enhancePreview(root, path, language, theme);
      if (cancelled) {
        return;
      }
      const pending = pendingViewRef.current;
      if (!pending) {
        return;
      }
      if (pending.hash) {
        const hash = decodeURIComponent(pending.hash);
        root.querySelector(`#${cssEscape(hash)}`)?.scrollIntoView({ block: "start" });
      } else if (typeof pending.scrollTop === "number") {
        root.scrollTop = pending.scrollTop;
      }
      pendingViewRef.current = null;
    })();
    return () => {
      cancelled = true;
    };
  }, [previewEpoch, html, path, settings.viewMode, language, theme]);

  useEffect(() => {
    document.documentElement.dataset.theme = theme;
    document.documentElement.lang = language === "zh" ? "zh-CN" : "en";
    mermaid.initialize({
      startOnLoad: false,
      securityLevel: "strict",
      theme: theme === "dark" ? "dark" : "default",
    });
    if (path && content && settings.viewMode === "preview") {
      void renderPreview(path, content, true);
    }
  }, [theme, language, path, content, settings.viewMode, renderPreview]);

  useEffect(() => {
    const unlistenPromise = listen<string>("markdown-changed", async () => {
      const current = pathRef.current;
      if (!current) {
        return;
      }
      try {
        const file = await readMarkdown(current);
        setContent(file.content);
        await renderPreview(file.path, file.content, true);
      } catch (err) {
        setError(typeof err === "string" ? err : t(language, "openFailed"));
      }
    });
    return () => {
      void unlistenPromise.then((unlisten) => unlisten());
    };
  }, [language, renderPreview]);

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
        const viewMode: ViewMode = settingsRef.current.viewMode === "preview" ? "source" : "preview";
        void persist({ ...settingsRef.current, viewMode });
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
      }
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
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

  const runFind = (direction: 1 | -1) => {
    if (!findQuery) {
      return;
    }
    const finder = (
      window as Window & {
        find?: (
          query: string,
          caseSensitive?: boolean,
          backwards?: boolean,
          wrap?: boolean,
        ) => boolean;
      }
    ).find;
    finder?.(findQuery, false, direction < 0, true);
  };

  const recentMenu = useMemo(() => settings.recentFiles, [settings.recentFiles]);

  if (!ready) {
    return <div className="app-shell" />;
  }

  return (
    <div className={`app-shell ${dragging ? "dragging" : ""}`}>
      <header className="toolbar">
        <button onClick={() => void pickFile()}>{t(language, "open")}</button>
        <button onClick={() => void goHistory(-1)} disabled={historyIndex <= 0}>
          {t(language, "back")}
        </button>
        <button
          onClick={() => void goHistory(1)}
          disabled={historyIndex < 0 || historyIndex >= history.length - 1}
        >
          {t(language, "forward")}
        </button>
        <button onClick={() => void refresh()} disabled={!path}>
          {t(language, "refresh")}
        </button>
        <button
          onClick={() =>
            void persist({
              ...settings,
              viewMode: settings.viewMode === "preview" ? "source" : "preview",
            })
          }
          disabled={!path}
        >
          {settings.viewMode === "preview" ? t(language, "source") : t(language, "preview")}
        </button>
        <button
          onClick={() =>
            void persist({ ...settings, outlineCollapsed: !settings.outlineCollapsed })
          }
        >
          {t(language, "outline")}
        </button>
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
          {t(language, "recent")}
          <select
            defaultValue=""
            onChange={(event) => {
              if (event.target.value) {
                void openPath(event.target.value);
                event.target.value = "";
              }
            }}
          >
            <option value="">{recentMenu.length ? t(language, "recent") : t(language, "noRecent")}</option>
            {recentMenu.map((item) => (
              <option key={item} value={item}>
                {fileName(item)}
              </option>
            ))}
          </select>
        </label>
      </header>

      {findOpen && (
        <div className="find-bar">
          <input
            autoFocus
            value={findQuery}
            placeholder={t(language, "findPlaceholder")}
            onChange={(event) => setFindQuery(event.target.value)}
            onKeyDown={(event) => {
              if (event.key === "Enter") {
                runFind(event.shiftKey ? -1 : 1);
              }
            }}
          />
          <button onClick={() => runFind(-1)}>{t(language, "findPrev")}</button>
          <button onClick={() => runFind(1)}>{t(language, "findNext")}</button>
          <button onClick={() => setFindOpen(false)}>{t(language, "close")}</button>
        </div>
      )}

      {error && (
        <div className="banner" onClick={() => setError(null)}>
          {error}
        </div>
      )}

      <div className="workspace">
        {!settings.outlineCollapsed && (
          <aside className="outline">
            <h2>{t(language, "outline")}</h2>
            {outline.map((item) => (
              <button
                key={item.id}
                className={`outline-item level-${item.level}`}
                onClick={() =>
                  previewRef.current?.querySelector(`#${cssEscape(item.id)}`)?.scrollIntoView()
                }
              >
                {item.text}
              </button>
            ))}
          </aside>
        )}

        <main className="content" style={{ zoom: settings.zoom } as React.CSSProperties}>
          {!path ? (
            <div className="empty-state">
              <h1>{t(language, "emptyTitle")}</h1>
              <p>{t(language, "emptyHint")}</p>
            </div>
          ) : settings.viewMode === "source" ? (
            <SourceView content={content} />
          ) : (
            <div
              ref={previewRef}
              className="preview markdown-body"
              onClick={(event) => void onPreviewClick(event)}
              dangerouslySetInnerHTML={{ __html: html }}
            />
          )}
        </main>
      </div>

      {dragging && <div className="drop-overlay">{t(language, "dropHint")}</div>}
    </div>
  );
}

async function enhancePreview(
  root: HTMLElement,
  filePath: string,
  language: "zh" | "en",
  theme: ResolvedTheme,
) {
  const images = Array.from(root.querySelectorAll("img"));
  await Promise.all(
    images.map(async (image) => {
      const src = image.getAttribute("src");
      if (!src || /^(https?:|data:)/i.test(src)) {
        return;
      }
      try {
        image.src = await readImageDataUrl(filePath, src);
      } catch {
        image.alt = image.alt || src;
      }
    }),
  );

  const mermaidNodes = Array.from(
    root.querySelectorAll("code.language-mermaid"),
  ) as HTMLElement[];
  for (const [index, node] of mermaidNodes.entries()) {
    const source = node.textContent || "";
    const container = document.createElement("div");
    container.className = "diagram mermaid-diagram";
    try {
      const id = `mermaid-${Date.now()}-${index}`;
      const { svg } = await mermaid.render(id, source);
      container.innerHTML = svg;
    } catch (err) {
      container.innerHTML = `<pre>${escapeHtml(source)}</pre><p>${escapeHtml(String(err))}</p>`;
    }
    node.parentElement?.replaceWith(container);
  }

  const deps = await checkPlantumlDeps();
  const plantumlNodes = Array.from(
    root.querySelectorAll("code.language-plantuml, code.language-puml"),
  ) as HTMLElement[];
  for (const node of plantumlNodes) {
    const source = node.textContent || "";
    const container = document.createElement("div");
    container.className = "diagram plantuml-diagram";
    if (!deps.jar || !deps.java || !deps.graphviz) {
      const reason = !deps.jar
        ? t(language, "plantumlJar")
        : !deps.java
          ? t(language, "plantumlJava")
          : t(language, "plantumlGraphviz");
      container.innerHTML = `<p class="diagram-error">${escapeHtml(reason)}</p><pre>${escapeHtml(source)}</pre>`;
    } else {
      try {
        container.innerHTML = await renderPlantuml(source);
      } catch (err) {
        container.innerHTML = `<p class="diagram-error">${escapeHtml(t(language, "plantumlFailed"))}</p><pre>${escapeHtml(source)}</pre><p>${escapeHtml(String(err))}</p>`;
      }
    }
    node.parentElement?.replaceWith(container);
  }

  root.dataset.theme = theme;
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

function escapeHtml(value: string) {
  return value
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;");
}
