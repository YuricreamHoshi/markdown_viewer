import { describe, expect, it } from "vitest";
import { renderMarkdown } from "./markdown";
import { tableText } from "./tables";

describe("technical preview", () => {
  it("preserves the original code independently of syntax highlighting and the fold controls", () => {
    const code = '\n\tconst html = "<a>&";\n\n  /* multi\n     line */\n';
    const { html } = renderMarkdown("```ts\n" + code + "```");
    expect(html).toContain('<span class="code-raw" hidden>' + code.replace(/"/g, "&quot;").replace("<a>&", "&lt;a&gt;&amp;") + "</span>");
    expect(html).toContain("hljs-keyword");
    expect(html).toContain("data-fold");
  });

  it("includes closing fences and metadata in the source range", () => {
    const { html } = renderMarkdown("---\ntitle: Notes\n---\n\n```mermaid\ngraph TD\nA-->B\n```");
    expect(html).toContain('data-source-line="5" data-source-end="8"');
    expect(html).toContain("A--&gt;B");
    expect(html).not.toContain("code-meta");
  });

  it("preserves blank spreadsheet cells and cleans tabs and newlines within a cell", () => {
    const rows = [["Parameter", "Default", "Description"], ["host", "", "API\n  server"], ["retry", "0", ""]];
    const table = { rows: rows.map(row => ({ cells: row.map(textContent => ({ textContent })) })) };
    expect(tableText(table as unknown as HTMLTableElement)).toBe(
      "Parameter\tDefault\tDescription\nhost\t\tAPI server\nretry\t0\t",
    );
  });
});
