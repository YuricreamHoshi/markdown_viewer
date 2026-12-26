import { setCodeFold } from "./codeblocks";
import type { FindMark, FindOptions } from "./types";

const SKIP_SELECTOR = ".diagram, .figure-toolbar, .figure-source, .find-skip, .code-meta, .code-gutter, .code-raw, .table-meta, .table-hint, svg, button";

export interface FindResult {
  total: number;
  current: number;
}

const savedTokens = new WeakMap<Element, Node[]>();

function flattenLine(line: Node) {
  const text = document.createTextNode(line.textContent ?? "");
  if (line instanceof Element) {
    savedTokens.set(line, Array.from(line.childNodes));
    line.replaceChildren(text);
  }
  return text;
}

export function clearFindMarks(root: HTMLElement) {
  const marks = Array.from(root.querySelectorAll("mark.find-hit"));
  const parents = new Set<Node>();
  for (const mark of marks) {
    const parent = mark.parentNode;
    if (parent instanceof Element) {
      const tokens = savedTokens.get(parent);
      if (tokens) {
        parent.replaceChildren(...tokens);
        savedTokens.delete(parent);
        continue;
      }
    }
    if (!parent) {
      continue;
    }
    while (mark.firstChild) {
      parent.insertBefore(mark.firstChild, mark);
    }
    parent.removeChild(mark);
    parents.add(parent);
  }
  for (const parent of parents) parent.normalize();
}

export function applyFind(
  root: HTMLElement,
  query: string,
  currentIndex: number,
  options: FindOptions = { caseSensitive: false, wholeWord: false },
): FindResult {
  clearFindMarks(root);
  const needle = query.trim();
  if (!needle) {
    return { total: 0, current: 0 };
  }

  // Highlight.js splits a single expression into several spans. Match each
  // numbered line as a unit so queries such as "return 20" find the full phrase.
  const walker = document.createTreeWalker(root, NodeFilter.SHOW_TEXT | NodeFilter.SHOW_ELEMENT, {
    acceptNode(node) {
      if (node instanceof Element) {
        if (node.matches(SKIP_SELECTOR)) return NodeFilter.FILTER_REJECT;
        if (!node.classList.contains("code-text")) return NodeFilter.FILTER_SKIP;
      } else if (node.parentElement?.closest(".code-text")) {
        return NodeFilter.FILTER_REJECT;
      }
      if (!node.textContent || !hasMatch(node.textContent, needle, options)) {
        return NodeFilter.FILTER_REJECT;
      }
      return NodeFilter.FILTER_ACCEPT;
    },
  });

  const nodes: Node[] = [];
  while (walker.nextNode()) {
    nodes.push(walker.currentNode);
  }

  let total = 0;
  for (const node of nodes) {
    const plain = node instanceof Text ? node : flattenLine(node);
    total += wrapMatches(plain, needle, total, options);
  }

  if (total === 0) {
    return { total: 0, current: 0 };
  }

  const current = ((currentIndex % total) + total) % total;
  const hits = Array.from(root.querySelectorAll("mark.find-hit"));
  hits.forEach((hit, index) => {
    hit.classList.toggle("find-current", index === current);
  });
  const currentHit = hits[current];
  if (currentHit) {
    const folded = currentHit.closest(".code-block.is-folded");
    if (folded) setCodeFold(folded, false);
    currentHit.scrollIntoView({ block: "center", inline: "nearest" });
  }
  return { total, current: current + 1 };
}

export function collectFindMarks(root: HTMLElement): FindMark[] {
  const height = Math.max(1, root.scrollHeight);
  const origin = root.getBoundingClientRect().top + root.clientTop - root.scrollTop;
  return Array.from(root.querySelectorAll("mark.find-hit")).map((hit) => {
    const anchor = hit.getClientRects().length ? hit : hit.closest(".code-block") ?? hit;
    const y = anchor.getBoundingClientRect().top - origin + 4;
    return {
      ratio: Math.min(1, Math.max(0, y / height)),
      current: hit.classList.contains("find-current"),
    };
  });
}

function wrapMatches(
  node: Text,
  query: string,
  startIndex: number,
  options: FindOptions,
): number {
  const text = node.textContent ?? "";
  const fragments: Array<string | HTMLElement> = [];
  let cursor = 0;
  let found = 0;

  while (cursor < text.length) {
    const index = findNextIndex(text, query, cursor, options);
    if (index < 0) {
      fragments.push(text.slice(cursor));
      break;
    }
    if (index > cursor) {
      fragments.push(text.slice(cursor, index));
    }
    const mark = document.createElement("mark");
    mark.className = "find-hit";
    mark.dataset.findIndex = String(startIndex + found);
    mark.textContent = text.slice(index, index + query.length);
    fragments.push(mark);
    found += 1;
    cursor = index + query.length;
  }

  if (found === 0) {
    return 0;
  }

  const parent = node.parentNode;
  if (!parent) {
    return 0;
  }
  for (const fragment of fragments) {
    parent.insertBefore(typeof fragment === "string" ? document.createTextNode(fragment) : fragment, node);
  }
  parent.removeChild(node);
  return found;
}

function hasMatch(text: string, query: string, options: FindOptions) {
  return findNextIndex(text, query, 0, options) >= 0;
}

function findNextIndex(text: string, query: string, from: number, options: FindOptions) {
  const haystack = options.caseSensitive ? text : text.toLowerCase();
  const needle = options.caseSensitive ? query : query.toLowerCase();
  let cursor = from;
  while (cursor <= haystack.length - needle.length) {
    const index = haystack.indexOf(needle, cursor);
    if (index < 0) {
      return -1;
    }
    if (!options.wholeWord || isWholeWord(text, index, query)) {
      return index;
    }
    cursor = index + 1;
  }
  return -1;
}

function isWholeWord(text: string, index: number, query: string) {
  if (!/^[A-Za-z0-9_]+$/.test(query)) {
    return true;
  }
  const before = text[index - 1] ?? "";
  const after = text[index + query.length] ?? "";
  return !isAsciiWordChar(before) && !isAsciiWordChar(after);
}

function isAsciiWordChar(value: string) {
  return /[A-Za-z0-9_]/.test(value);
}
