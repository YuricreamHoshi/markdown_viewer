import { describe, expect, it } from "vitest";
import { createTab, emptySession, toSessionTab } from "./session";
import { DEFAULT_SETTINGS, migrateSettings, sanitizeSettings } from "./settings";

describe("settings and reader sessions", () => {
  it("keeps legacy reading preferences while migrating the tab list", () => {
    const loaded = migrateSettings({
      openTabs: ["a.md", "b.md"], lastFile: "b.md", zoom: 1.2, viewMode: "source",
      readingWidth: "narrow", theme: "dark", figureFit: false,
    });
    expect(loaded).toMatchObject({ fontScale: 1.2, readingWidth: "narrow", theme: "dark", figureFit: false });
    expect(loaded.session?.tabs[1]).toMatchObject({ id: loaded.session?.activeTabId, viewMode: "source" });
  });

  it("limits invalid display values without disturbing other preferences", () => {
    const loaded = migrateSettings({ filesWidth: -20, outlineWidth: 1e6, fontScale: NaN, codeWrap: true });
    expect(loaded).toMatchObject({
      filesWidth: 180, outlineWidth: 420, fontScale: DEFAULT_SETTINGS.fontScale, codeWrap: true,
    });
  });

  it("retains two copies of a document, their modes and their distinct positions", () => {
    const a = toSessionTab(createTab("a.md"));
    const b = toSessionTab(createTab("a.md", "source"));
    a.position = { ...a.position, blockKey: "fn", sourceLine: 8, blockOffset: 12.5 };
    b.position.sourceLine = 110;
    const session = { ...emptySession(), tabs: [a, b], activeTabId: a.id, activationOrder: [b.id, a.id] };
    const restored = migrateSettings({ session }).session!;
    expect(restored.activeTabId).toBe(a.id);
    expect(restored.activationOrder).toEqual([b.id, a.id]);
    expect(restored.tabs[0].position).toMatchObject(a.position);
    expect(restored.tabs[1].position).toMatchObject(b.position);
  });

  it("replaces invalid saved numbers before writing a session snapshot", () => {
    const tab = toSessionTab(createTab("a.md"));
    tab.position = { ...tab.position, sourceLine: Number.NaN, blockOffset: Number.POSITIVE_INFINITY, scrollTop: -12 };
    tab.historyIndex = 1.5;
    const sanitized = sanitizeSettings({
      ...DEFAULT_SETTINGS,
      fontScale: Number.NaN,
      window: { width: Number.NaN, height: 800, x: Number.POSITIVE_INFINITY, y: 40 },
      session: { ...emptySession(), tabs: [tab], activeTabId: tab.id, activationOrder: [tab.id] },
    });
    expect(sanitized.fontScale).toBe(DEFAULT_SETTINGS.fontScale);
    expect(sanitized.window).toBeNull();
    expect(sanitized.session?.tabs[0].position).toMatchObject({ sourceLine: 1, blockOffset: 0, scrollTop: 0 });
    expect(sanitized.session?.tabs[0].historyIndex).toBe(-1);
  });
});
