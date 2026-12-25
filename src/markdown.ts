import MarkdownIt from "markdown-it";
import taskLists from "markdown-it-task-lists";
import hljs from "highlight.js/lib/common";
import type { OutlineItem } from "./types";

const md = new MarkdownIt({
  html: true,
  linkify: true,
  breaks: false,
  highlight(code, language) {
    if (language && hljs.getLanguage(language)) {
      try {
        return hljs.highlight(code, { language }).value;
      } catch {
        return "";
      }
    }
    return "";
  },
});

md.use(taskLists, { enabled: true, label: true });
enableStrikethrough(md);

const defaultValidateLink = md.validateLink.bind(md);
md.validateLink = (url) => {
  if (/^file:/i.test(url.trim())) {
    return true;
  }
  return defaultValidateLink(url);
};

const defaultFence =
  md.renderer.rules.fence ??
  ((tokens, idx, options, _env, self) => self.renderToken(tokens, idx, options));

md.renderer.rules.fence = (tokens, idx, options, env, self) => {
  const lang = tokens[idx].info.trim().split(/\s+/g)[0]?.toLowerCase() ?? "";
  if (lang === "mermaid" || lang === "plantuml" || lang === "puml") {
    const type = lang === "mermaid" ? "mermaid" : "plantuml";
    const source = md.utils.escapeHtml(tokens[idx].content);
    return `<div class="diagram diagram-placeholder" data-diagram-type="${type}"><div class="diagram-pending"></div><pre class="diagram-source">${source}</pre></div>\n`;
  }
  return defaultFence(tokens, idx, options, env, self);
};

const defaultTableOpen =
  md.renderer.rules.table_open ??
  ((tokens, idx, options, _env, self) => self.renderToken(tokens, idx, options));
const defaultTableClose =
  md.renderer.rules.table_close ??
  ((tokens, idx, options, _env, self) => self.renderToken(tokens, idx, options));

md.renderer.rules.table_open = (tokens, idx, options, env, self) =>
  `<div class="table-wrap">${defaultTableOpen(tokens, idx, options, env, self)}`;
md.renderer.rules.table_close = (tokens, idx, options, env, self) =>
  `${defaultTableClose(tokens, idx, options, env, self)}</div>`;

export function stripFrontMatter(source: string): string {
  if (!source.startsWith("---")) {
    return source;
  }
  const match = source.match(/^---\r?\n[\s\S]*?\r?\n---\r?\n?/);
  return match ? source.slice(match[0].length) : source;
}

export function renderMarkdown(source: string): { html: string; outline: OutlineItem[] } {
  const tokens = md.parse(stripFrontMatter(source), {});
  const outline: OutlineItem[] = [];
  const used = new Map<string, number>();

  for (let i = 0; i < tokens.length; i += 1) {
    const token = tokens[i];
    if (token.type !== "heading_open") {
      continue;
    }
    const inline = tokens[i + 1];
    const text = headingText(inline) || "heading";
    const id = uniqueSlug(text, used);
    token.attrSet("id", id);
    outline.push({
      id,
      level: Number(token.tag.slice(1)),
      text,
    });
  }

  return { html: md.renderer.render(tokens, md.options, {}), outline };
}

export function slugify(text: string): string {
  // Match GitHub / VS Code heading anchors used by the explanation docs.
  return (
    text
      .trim()
      .toLowerCase()
      .replace(/[^\p{L}\p{M}\p{N}\p{Pc}\- ]/gu, "")
      .replace(/ /g, "-") || "heading"
  );
}

function headingText(inline: { content?: string; children?: Array<{ content?: string }> | null } | undefined): string {
  if (!inline) {
    return "";
  }
  if (inline.children?.length) {
    return inline.children.map((child) => child.content ?? "").join("").trim();
  }
  return inline.content?.trim() ?? "";
}

function uniqueSlug(text: string, used: Map<string, number>): string {
  const base = slugify(text);
  const count = used.get(base) ?? 0;
  used.set(base, count + 1);
  return count === 0 ? base : `${base}-${count}`;
}

function enableStrikethrough(instance: typeof md) {
  instance.inline.ruler.after("emphasis", "strikethrough", (state, silent) => {
    const start = state.pos;
    if (state.src.charCodeAt(start) !== 0x7e || state.src.charCodeAt(start + 1) !== 0x7e) {
      return false;
    }
    const match = state.src.slice(start + 2).indexOf("~~");
    if (match < 0) {
      return false;
    }
    if (!silent) {
      const tokenOpen = state.push("s_open", "s", 1);
      tokenOpen.markup = "~~";
      const text = state.push("text", "", 0);
      text.content = state.src.slice(start + 2, start + 2 + match);
      const tokenClose = state.push("s_close", "s", -1);
      tokenClose.markup = "~~";
    }
    state.pos = start + 4 + match;
    return true;
  });
}
