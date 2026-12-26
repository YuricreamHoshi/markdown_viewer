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

const LANGUAGE_NAMES = new Map([
  ["ts", "TypeScript"], ["js", "JavaScript"], ["tsx", "TypeScript JSX"], ["jsx", "JavaScript JSX"],
  ["py", "Python"], ["md", "Markdown"], ["sh", "Shell"], ["rs", "Rust"],
]);

const defaultFence =
  md.renderer.rules.fence ??
  ((tokens, idx, options, _env, self) => self.renderToken(tokens, idx, options));

md.renderer.rules.fence = (tokens, idx, options, env, self) => {
  const lang = tokens[idx].info.trim().split(/\s+/g)[0]?.toLowerCase() ?? "";
  const line = sourceLine(tokens[idx], env);
  const end = sourceEnd(tokens[idx], env);
  if (lang === "mermaid" || lang === "plantuml" || lang === "puml") {
    const type = lang === "mermaid" ? "mermaid" : "plantuml";
    const source = md.utils.escapeHtml(tokens[idx].content);
    return `<div class="diagram diagram-placeholder" data-diagram-type="${type}" data-source-line="${line}" data-source-end="${end}"><div class="diagram-pending"></div><pre class="diagram-source">${source}</pre></div>\n`;
  }
  const rendered = defaultFence(tokens, idx, options, env, self);
  const label = md.utils.escapeHtml(LANGUAGE_NAMES.get(lang) ?? (lang || "text"));
  const badge = md.utils.escapeHtml((lang || "txt").slice(0, 3).toUpperCase());
  const raw = md.utils.escapeHtml(tokens[idx].content);
  return `<div class="code-block" data-source-line="${line}" data-source-end="${end}"><div class="code-meta"><span><b>${badge}</b>${label}</span><button type="button" data-wrap></button><button type="button" data-fold></button><button type="button" data-copy></button></div><span class="code-raw" hidden>${raw}</span>${rendered}</div>\n`;
};

const defaultTableOpen =
  md.renderer.rules.table_open ??
  ((tokens, idx, options, _env, self) => self.renderToken(tokens, idx, options));
const defaultTableClose =
  md.renderer.rules.table_close ??
  ((tokens, idx, options, _env, self) => self.renderToken(tokens, idx, options));

md.renderer.rules.table_open = (tokens, idx, options, env, self) =>
  `<div class="table-wrap" data-source-line="${sourceLine(tokens[idx], env)}" data-source-end="${sourceEnd(tokens[idx], env)}"><div class="table-meta"><span></span><button type="button" data-copy-table></button></div><div class="table-scroll">${defaultTableOpen(tokens, idx, options, env, self)}`;
md.renderer.rules.table_close = (tokens, idx, options, env, self) =>
  `${defaultTableClose(tokens, idx, options, env, self)}</div></div>`;

md.core.ruler.push("source_lines", (state) => {
  for (const token of state.tokens) {
    if (!token.map || token.nesting === -1) {
      continue;
    }
    if (
      token.type.endsWith("_open") ||
      token.type === "fence" ||
      token.type === "hr" ||
      token.type === "html_block"
    ) {
      token.attrSet("data-source-line", String(sourceLine(token, state.env)));
      token.attrSet("data-source-end", String(sourceEnd(token, state.env)));
    }
  }
});

export function stripFrontMatter(source: string): string {
  if (!source.startsWith("---")) {
    return source;
  }
  const match = source.match(/^---\r?\n[\s\S]*?\r?\n---\r?\n?/);
  return match ? source.slice(match[0].length) : source;
}

export function relaxCjkEmphasis(source: string): string {
  const slots: string[] = [];
  const stash = (chunk: string) => {
    slots.push(chunk);
    return `\u0000${slots.length - 1}\u0000`;
  };
  let text = source.replace(/```[\s\S]*?```|~~~[\s\S]*?~~~/g, stash);
  text = text.replace(/`[^`\n]+`/g, stash);
  text = text.replace(/\*{1,3}|_{1,3}/gu, (match, offset, whole: string) => {
    const before = whole[offset - 1] ?? "";
    const after = whole[offset + match.length] ?? "";
    const punct = /[\p{P}\p{S}]/u;
    let next = match;
    if (before && punct.test(before)) {
      next = `\u200b${next}`;
    }
    if (after && punct.test(after)) {
      next = `${next}\u200b`;
    }
    return next;
  });
  return text.replace(/\u0000(\d+)\u0000/g, (_match, index) => slots[Number(index)] ?? "");
}

export function collectRelatedHrefs(source: string): string[] {
  const hrefs = new Set<string>();
  const pattern = /!\[[^\]]*]\(([^)]+)\)|\[[^\]]*]\(([^)]+)\)/g;
  for (const match of source.matchAll(pattern)) {
    const raw = (match[1] ?? match[2] ?? "").trim().replace(/^<|>$/g, "");
    const href = raw.split(/\s+/)[0]?.split("#")[0] ?? "";
    if (!href || /^(https?:|mailto:|data:)/i.test(href)) {
      continue;
    }
    if (/\.(svg|png|jpe?g|gif|webp|bmp|drawio|puml|plantuml)$/i.test(href)) {
      hrefs.add(href);
    }
  }
  return Array.from(hrefs);
}

export function renderMarkdown(source: string): { html: string; outline: OutlineItem[] } {
  const stripped = stripFrontMatter(source);
  const lineOffset = source.slice(0, source.length - stripped.length).split(/\r?\n/).length - 1;
  const env = { lineOffset: Math.max(0, lineOffset) };
  const tokens = md.parse(relaxCjkEmphasis(stripped), env);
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
      line: (token.map?.[0] ?? 0) + 1 + Math.max(0, lineOffset),
    });
  }

  return { html: md.renderer.render(tokens, md.options, env), outline };
}

function sourceLine(token: { map?: [number, number] | null }, env: unknown) {
  const offset =
    env && typeof env === "object" && "lineOffset" in env ? Number((env as { lineOffset?: number }).lineOffset) || 0 : 0;
  return (token.map?.[0] ?? 0) + 1 + Math.max(0, offset);
}

function sourceEnd(token: { map?: [number, number] | null }, env: unknown) {
  const length = token.map ? token.map[1] - token.map[0] : 1;
  return sourceLine(token, env) + Math.max(0, length - 1);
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
