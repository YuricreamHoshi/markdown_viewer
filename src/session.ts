import { fileName, samePath } from "./paths";
import type { HistoryEntry, ReadingPosition, SessionState, SessionTab, TabEntry, ViewMode } from "./types";

export function emptyPosition(mode: ViewMode = "preview"): ReadingPosition {
  return { mode, headingId: null, sourceLine: 1, blockOffset: 0, scrollTop: 0 };
}

export function emptySession(): SessionState {
  return { version: 2, tabs: [], activeTabId: null, activationOrder: [], closedTabs: [] };
}

export function createTab(path: string, viewMode: ViewMode = "preview"): TabEntry {
  return {
    id: crypto.randomUUID(),
    path,
    title: fileName(path),
    heading: null,
    viewMode,
    position: emptyPosition(viewMode),
    history: [],
    historyIndex: -1,
    loadError: null,
  };
}

export function toSessionTab({ id, path, heading, viewMode, position, history, historyIndex }: TabEntry): SessionTab {
  return { id, path, heading, viewMode, position, history, historyIndex };
}

export function normalizePosition(position: ReadingPosition | undefined, mode: ViewMode): ReadingPosition {
  return {
    mode,
    headingId: typeof position?.headingId === "string" ? position.headingId : null,
    blockKey: typeof position?.blockKey === "string" ? position.blockKey : null,
    sourceLine: Number.isSafeInteger(position?.sourceLine) ? Math.max(1, position!.sourceLine) : 1,
    blockOffset: Number.isFinite(position?.blockOffset) ? position!.blockOffset : 0,
    scrollTop: Number.isFinite(position?.scrollTop) ? Math.max(0, position!.scrollTop) : 0,
  };
}

function validPath(path: unknown): path is string {
  return typeof path === "string" && path.trim().length > 0;
}

export function migrateSession(input: {
  session?: SessionState | null;
  openTabs?: string[];
  lastFile?: string | null;
  viewMode?: ViewMode;
}) {
  const session = input.session;
  if (!session || !Array.isArray(session.tabs)) {
    const paths = Array.isArray(input.openTabs) ? input.openTabs.filter(validPath) : [];
    if (!paths.length && validPath(input.lastFile)) paths.push(input.lastFile);
    const tabs = paths.map((path) => createTab(path, input.viewMode === "source" ? "source" : "preview"));
    const active = tabs.find((tab) => samePath(tab.path, input.lastFile ?? "")) ?? tabs[0];
    return {
      tabs,
      activeTabId: active?.id ?? null,
      activationOrder: active ? [active.id] : [],
      closedTabs: [] as TabEntry[],
    };
  }

  const ids = new Set<string>();
  function restore(record: SessionTab): TabEntry[] {
    if (!validPath(record?.path)) return [];
    const tab = createTab(record.path, record.viewMode === "source" ? "source" : "preview");
    if (validPath(record.id) && !ids.has(record.id)) tab.id = record.id;
    ids.add(tab.id);
    tab.position = normalizePosition(record.position, tab.viewMode);
    tab.heading = typeof record.heading === "string" && record.heading.trim()
      ? record.heading
      : tab.position.headingId?.replace(/-/g, " ") || null;
    if (Array.isArray(record.history)) {
      record.history.forEach((item, index) => {
        if (!validPath(item?.path)) return;
        if (index === record.historyIndex && samePath(item.path, record.path)) {
          tab.historyIndex = tab.history.length;
        }
        tab.history.push({
          path: item.path,
          hash: typeof item.hash === "string" ? item.hash : null,
          position: normalizePosition(item.position, item.position?.mode === "source" ? "source" : "preview"),
        });
      });
    }
    if (tab.historyIndex < 0) tab.history = [];
    return [tab];
  }

  const tabs = session.tabs.flatMap(restore);
  const order = Array.isArray(session.activationOrder) ? session.activationOrder : [];
  const activationOrder = [...new Set(order.filter((id) => ids.has(id)).reverse())].reverse();
  const activeTabId = session.activeTabId && ids.has(session.activeTabId)
    ? session.activeTabId
    : activationOrder[activationOrder.length - 1] ?? tabs[0]?.id ?? null;
  const closedTabs = Array.isArray(session.closedTabs) ? session.closedTabs.flatMap(restore).slice(0, 12) : [];
  return { tabs, activeTabId, activationOrder, closedTabs };
}

export function touchActivation(order: string[], id: string) {
  return [...order.filter((item) => item !== id), id];
}

export function selectStartupTab(
  tabs: Array<{ id: string; path: string }>,
  activationOrder: string[],
  activeTabId: string | null,
  startupPath: string | null,
): string | null {
  const matches = tabs.filter((tab) => !startupPath || samePath(tab.path, startupPath));
  if (startupPath) {
    for (const id of [...activationOrder].reverse()) {
      if (matches.some((tab) => tab.id === id)) return id;
    }
  }
  return matches.find((tab) => tab.id === activeTabId)?.id ?? matches[0]?.id ?? null;
}

export function pushHistory(tab: TabEntry, next: HistoryEntry): TabEntry {
  const history = saveHistoryPosition(tab).history.slice(0, tab.historyIndex + 1);
  if (!history.length) {
    history.push({ path: tab.path, hash: null, position: tab.position });
  }
  history.push(next);
  return {
    ...tab,
    path: next.path,
    title: fileName(next.path),
    position: next.position,
    viewMode: next.position.mode,
    heading: null,
    loadError: null,
    history,
    historyIndex: history.length - 1,
  };
}

export function saveHistoryPosition(tab: TabEntry): TabEntry {
  if (!tab.history[tab.historyIndex]) return tab;
  const history = [...tab.history];
  history[tab.historyIndex] = { ...history[tab.historyIndex], position: tab.position };
  return { ...tab, history };
}

export function visitHistory(tab: TabEntry, index: number): TabEntry {
  const target = tab.history[index];
  return {
    ...saveHistoryPosition(tab),
    historyIndex: index,
    path: target.path,
    title: fileName(target.path),
    position: target.position,
    viewMode: target.position.mode,
    heading: null,
    loadError: null,
  };
}

// A later user action supersedes both the link resolution and the file read.
export function createNavigation() {
  let generation = 0;
  return {
    begin() {
      const request = ++generation;
      return () => request === generation;
    },
  };
}
