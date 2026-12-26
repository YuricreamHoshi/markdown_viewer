import type { FindMark, FindOptions } from "./types";

const SKIP_SELECTOR = ".diagram-source, .figure-toolbar, .find-skip, .code-meta";

export interface FindResult {
  total: number;
  current: number;
}

export function clearFindMarks(root: HTMLElement) {
  const marks = Array.from(root.querySelectorAll("mark.find-hit"));
  for (const mark of marks) {
    const parent = mark.parentNode;
    if (!parent) {
      continue;
    }
    while (mark.firstChild) {
      parent.insertBefore(mark.firstChild, mark);
    }
    parent.removeChild(mark);
    parent.normalize();
  }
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

  const walker = document.createTreeWalker(root, NodeFilter.SHOW_TEXT, {
    acceptNode(node) {
      const parent = node.parentElement;
      if (!parent || parent.closest(SKIP_SELECTOR)) {
        return NodeFilter.FILTER_REJECT;
      }
      if (!node.textContent || !hasMatch(node.textContent, needle, options)) {
        return NodeFilter.FILTER_REJECT;
      }
      return NodeFilter.FILTER_ACCEPT;
    },
  });

  const nodes: Text[] = [];
  while (walker.nextNode()) {
    nodes.push(walker.currentNode as Text);
  }

  let total = 0;
  for (const node of nodes) {
    total += wrapMatches(node, needle, total, options);
  }

  if (total === 0) {
    return { total: 0, current: 0 };
  }

  const current = ((currentIndex % total) + total) % total;
  const hits = Array.from(root.querySelectorAll("mark.find-hit"));
  hits.forEach((hit, index) => {
    hit.classList.toggle("find-current", index === current);
  });
  hits[current]?.scrollIntoView({ block: "center", inline: "nearest" });
  return { total, current: current + 1 };
}

export function collectFindMarks(root: HTMLElement): FindMark[] {
  const height = Math.max(1, root.scrollHeight);
  return Array.from(root.querySelectorAll("mark.find-hit")).map((hit) => ({
    ratio: Math.min(1, Math.max(0, ((hit as HTMLElement).offsetTop + 4) / height)),
    current: hit.classList.contains("find-current"),
  }));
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
