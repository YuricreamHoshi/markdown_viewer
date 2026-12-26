import { describe, expect, it } from "vitest";
import {
  createTab,
  createNavigation,
  emptyPosition,
  emptySession,
  saveHistoryPosition,
  toSessionTab,
  visitHistory,
  migrateSession,
  pushHistory,
  selectStartupTab,
  touchActivation,
} from "./session";

describe("session restore", () => {
  it("keeps readable chapter names and independent positions across close and restart", () => {
    const preview = createTab("D:/diagrams.md");
    const source = createTab(preview.path, "source");
    preview.heading = "Mermaid 流程图";
    preview.position.headingId = "mermaid-流程图";
    source.heading = "PlantUML (HTTP-API)";
    source.position.headingId = "plantuml-http-api";
    source.position.sourceLine = 184;
    const restored = migrateSession({
      session: {
        ...emptySession(),
        tabs: [toSessionTab(preview)],
        closedTabs: [toSessionTab(source)],
        activationOrder: [source.id, preview.id],
      },
    });
    expect(restored.tabs[0].heading).toBe(preview.heading);
    expect(restored.activationOrder).toEqual([preview.id]);
    const [reopened] = restored.closedTabs;
    expect(reopened.heading).toBe(source.heading);
    expect(reopened.position.sourceLine).toBe(184);
    expect(reopened.viewMode).toBe("source");
    const tabs = [...restored.tabs, reopened];
    const order = touchActivation(restored.activationOrder, reopened.id);
    expect(selectStartupTab(tabs, order, preview.id, source.path)).toBe(source.id);
    expect(selectStartupTab(tabs, order, preview.id, null)).toBe(preview.id);
    expect(order).toEqual([preview.id, source.id]);
  });

  it("uses legacy anchors only when the chapter name is unavailable", () => {
    const tab = createTab("guide.md");
    tab.position.headingId = "old-section";
    const legacy = toSessionTab(tab);
    delete legacy.heading;
    const session = { ...emptySession(), tabs: [legacy], closedTabs: [{ ...legacy, heading: null }] };
    const restored = migrateSession({ session });
    expect(restored.tabs[0].heading).toBe("old section");
    expect(restored.closedTabs[0].heading).toBe("old section");
    expect(restored.closedTabs[0].id).not.toBe(restored.tabs[0].id);
    expect(selectStartupTab(restored.tabs, [], null, tab.path)).toBe(tab.id);
  });

  it("matches canonical Windows paths without matching another directory", () => {
    const tabs = [{ id: "a", path: "C:/book/doc.md" }, { id: "b", path: "D:/book/doc.md" }];
    expect(selectStartupTab(tabs, [], "b", "\\\\?\\c:\\BOOK\\.\\src\\..\\doc.md")).toBe("a");
    expect(selectStartupTab(tabs, [], "b", "E:/book/doc.md")).toBeNull();
  });

  it("restores only the closed stack after closing the last tab", () => {
    const closed = createTab("A.md", "source");
    closed.position.sourceLine = 184;
    const result = migrateSession({
      session: { ...emptySession(), closedTabs: [toSessionTab(closed)] },
      openTabs: ["obsolete.md"], lastFile: "obsolete.md",
    });
    expect(result.tabs).toEqual([]);
    expect(result.activeTabId).toBeNull();
    expect(result.closedTabs[0].position.sourceLine).toBe(184);
    expect(result.closedTabs[0].viewMode).toBe("source");
  });

  it("keeps healthy records when a path is missing, IDs collide or history has gaps", () => {
    const first = createTab("A.md");
    const next = pushHistory(first, { path: "B.md", hash: null, position: emptyPosition() });
    const session = {
      ...emptySession(),
      tabs: [
        { ...toSessionTab(first), path: "" },
        { ...toSessionTab(next), history: [null, ...next.history], historyIndex: 2 },
        { ...toSessionTab(first), path: "C.md" },
      ],
      activationOrder: [first.id, "gone", first.id],
    };
    const result = migrateSession({ session: session as unknown as ReturnType<typeof emptySession> });
    expect(result.tabs.map((tab) => tab.path)).toEqual(["B.md", "C.md"]);
    expect(result.tabs[0].id).not.toBe(result.tabs[1].id);
    expect(result.tabs[0].historyIndex).toBe(1);
    expect(result.activationOrder).toEqual([first.id]);
  });

  it("restores the actual departure point on both sides of a same-page link", () => {
    const start = createTab("guide.md");
    start.position.sourceLine = 13;
    const linked = pushHistory(start, {
      path: "guide.md", hash: "notes", position: { ...emptyPosition(), sourceLine: 42 },
    });
    const back = visitHistory({ ...linked, position: { ...emptyPosition("source"), sourceLine: 74 } }, 0);
    expect(back.position.sourceLine).toBe(13);
    const restored = migrateSession({
      session: { ...emptySession(), tabs: [toSessionTab(saveHistoryPosition(back))] },
    });
    const forward = visitHistory(restored.tabs[0], 1);
    expect(forward.position.sourceLine).toBe(74);
    expect(forward.viewMode).toBe("source");
    const branched = pushHistory(back, { path: "other.md", hash: null, position: emptyPosition() });
    expect(branched.history.map((item) => item.path)).toEqual(["guide.md", "other.md"]);
    expect(back.history[1].hash).toBe("notes");
  });

  it("ignores the late result of two deferred opens even on the same tab", async () => {
    const navigation = createNavigation();
    const committed: string[] = [];
    async function open(file: Promise<string>) {
      const current = navigation.begin();
      const path = await file;
      if (current()) committed.push(path);
    }
    let finish!: (path: string) => void;
    const delayed = open(new Promise<string>((resolve) => { finish = resolve; }));
    await open(Promise.resolve("B.md"));
    finish("A.md");
    await delayed;
    expect(committed).toEqual(["B.md"]);
  });

  it("migrates legacy open tabs and selects lastFile", () => {
    const migrated = migrateSession({
      openTabs: ["H:/docs/a.md", "H:/docs/b.md"],
      lastFile: "H:/docs/b.md",
      viewMode: "source",
    });
    expect(migrated.tabs).toHaveLength(2);
    expect(migrated.tabs[0]?.viewMode).toBe("source");
    expect(migrated.tabs.find((tab) => tab.id === migrated.activeTabId)?.path).toBe("H:/docs/b.md");
  });

  it("keeps duplicate paths as independent tabs", () => {
    const first = createTab("H:/docs/a.md");
    const second = createTab("H:/docs/a.md", "source");
    expect(first.id).not.toBe(second.id);
    expect(second.viewMode).toBe("source");
  });

  it("selects the most recently activated matching tab for an external file", () => {
    const tabs = [
      { id: "a", path: "H:/docs/architecture.md" },
      { id: "b", path: "H:/docs/architecture.md" },
      { id: "c", path: "H:/docs/README.md" },
    ];
    expect(selectStartupTab(tabs, ["a", "b", "c"], "c", "H:/docs/architecture.md")).toBe("b");
    expect(selectStartupTab(tabs, ["b", "a", "c"], "c", "H:/docs/architecture.md")).toBe("a");
    expect(selectStartupTab(tabs, ["a", "b", "c"], "c", null)).toBe("c");
    expect(selectStartupTab(tabs, ["a", "b", "c"], "c", "H:/other/architecture.md")).toBeNull();
  });

  it("records history without dropping later scroll positions", () => {
    const tab = createTab("H:/docs/index.md");
    const withHistory = pushHistory(
      { ...tab, position: { ...tab.position, scrollTop: 240 } },
      {
        path: "H:/docs/diagrams.md",
        hash: "mermaid",
        position: { mode: "preview", headingId: "mermaid", sourceLine: 1, blockOffset: 0, scrollTop: 0 },
      },
    );
    expect(withHistory.history).toHaveLength(2);
    expect(withHistory.historyIndex).toBe(1);
    expect(withHistory.history[0]?.position.scrollTop).toBe(240);
    expect(touchActivation(["a", "b"], "a")).toEqual(["b", "a"]);
  });
});
