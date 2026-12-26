import { describe, expect, it } from "vitest";
import { capturePreviewPosition, headingForLine, locateSourceLine, restorePreviewPosition, sourceKey } from "./position";
import { renderMarkdown } from "./markdown";

function preview(blocks: Array<{ first: number; last: number; top: number; text: string }>, scrollTop = 0) {
  const root = {
    scrollTop, clientTop: 0,
    getBoundingClientRect: () => ({ top: 120 }),
    querySelectorAll: () => blocks.map(({ first, last, top, text }) => ({
      tagName: "P",
      textContent: text,
      dataset: { sourceLine: String(first), sourceEnd: String(last) },
      getBoundingClientRect: () => ({ top: top + 120 - root.scrollTop }),
      offsetHeight: 200,
      querySelector: () => null,
    })),
  };
  return root as unknown as HTMLElement;
}

describe("preview positions", () => {
  it("keeps a multiline paragraph and its offset after earlier text is inserted", () => {
    const root = preview([{ first: 10, last: 19, top: 320, text: "paragraph" }], 420);
    const position = capturePreviewPosition(root, "preview", null);
    expect(position.sourceLine).toBe(15);
    expect(position.blockOffset).toBe(100);
    const updated = preview([
      { first: 10, last: 19, top: 320, text: "inserted" },
      { first: 20, last: 29, top: 600, text: "paragraph" },
    ]);
    restorePreviewPosition(updated, position);
    expect(updated.scrollTop).toBe(700);
    root.scrollTop = 0;
    restorePreviewPosition(root, { ...position, mode: "source", blockKey: sourceKey("paragraph"), blockOffset: 0 });
    expect(root.scrollTop).toBe(420);
  });

  it("returns to the top when both paragraph and section have disappeared", () => {
    const root = preview([{ first: 40, last: 40, top: 700, text: "removed" }], 712);
    const position = capturePreviewPosition(root, "preview", null);
    const updated = preview([{ first: 40, last: 40, top: 930, text: "different" }], 500);
    expect(restorePreviewPosition(updated, position)).toBe(false);
    expect(updated.scrollTop).toBe(0);
  });
});

describe("markdown source lines", () => {
  it("matches a source line after an edit, then falls back to its heading or the top", () => {
    const position = { mode: "source" as const, sourceLine: 15, blockKey: sourceKey("old line"),
      blockOffset: 2, scrollTop: 350, headingId: "details" };
    expect(locateSourceLine(position, 30, (line) => line === 19 ? "old line" : "new", 8)).toBe(19);
    expect(locateSourceLine(position, 30, () => "new", 8)).toBe(8);
    expect(locateSourceLine(position, 30, () => "new")).toBe(1);
  });

  it("keeps heading lines after front matter", () => {
    const rendered = renderMarkdown(`---\ntitle: Demo\n---\n\n# Title\n\n## Code\n`);
    expect(rendered.outline[0]?.line).toBe(5);
    expect(rendered.outline[1]?.text).toBe("Code");
    expect(rendered.html).toContain('data-source-line="5"');
  });

  it("finds the heading that owns a source line", () => {
    const outline = [
      { id: "a", level: 1, text: "A", line: 1 },
      { id: "b", level: 2, text: "B", line: 8 },
    ];
    expect(headingForLine(outline, 9)?.id).toBe("b");
  });
});
