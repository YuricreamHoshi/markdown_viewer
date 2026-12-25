import MarkdownIt from "markdown-it";
import taskLists from "markdown-it-task-lists";
import hljs from "highlight.js";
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
    const text = inline?.content?.trim() || "heading";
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
  return text
    .trim()
    .toLowerCase()
    .replace(/[^\p{L}\p{N}\s-]/gu, "")
    .replace(/\s+/g, "-")
    .replace(/-+/g, "-")
    .replace(/^-|-$/g, "") || "heading";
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
