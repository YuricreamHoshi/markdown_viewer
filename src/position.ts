import type { OutlineItem, ReadingPosition, ViewMode } from "./types";

export function headingForLine(outline: OutlineItem[], line: number) {
  for (let index = outline.length - 1; index >= 0; index--) {
    if (outline[index].line <= line) return outline[index];
  }
  return outline[0] ?? null;
}

function topInRoot(root: HTMLElement, node: HTMLElement) {
  return node.getBoundingClientRect().top - root.getBoundingClientRect().top - root.clientTop + root.scrollTop;
}

function blocksIn(root: HTMLElement) {
  return Array.from(root.querySelectorAll<HTMLElement>("[data-source-line]"));
}

// Store a short fingerprint, not the document text. Exclude translated toolbars.
function blockKey(node: HTMLElement) {
  const body = node.querySelector(".code-raw, .diagram-source, table") ?? node;
  const text = body.textContent?.trim() || node.querySelector("img")?.getAttribute("src") || "";
  return fingerprint(node.tagName, text);
}

function fingerprint(tag: string, text: string) {
  let hash = 0;
  for (let i = 0; i < text.length; i++) {
    hash = (Math.imul(hash, 31) + text.charCodeAt(i)) | 0;
  }
  return tag + "-" + hash.toString(36);
}

export function sourceKey(text: string) {
  return fingerprint("line", text);
}

export function locateSourceLine(
  position: ReadingPosition,
  count: number,
  textAt: (line: number) => string,
  headingLine?: number,
) {
  const expected = position.sourceLine;
  if (!position.blockKey?.startsWith("line-")) return Math.min(count, expected);
  for (let delta = 0; delta <= 100; delta++) {
    for (const line of [expected + delta, expected - delta]) {
      if (line >= 1 && line <= count && sourceKey(textAt(line)) === position.blockKey) return line;
    }
  }
  return Math.min(count, headingLine ?? 1);
}

function sourceRange(node: HTMLElement) {
  const first = Number(node.dataset.sourceLine) || 1;
  return { first, last: Math.max(first, Number(node.dataset.sourceEnd) || first) };
}

export function capturePreviewPosition(
  root: HTMLElement,
  mode: ViewMode,
  headingId: string | null,
): ReadingPosition {
  const scrollTop = root.scrollTop;
  const start = { mode, headingId, sourceLine: 1, blockOffset: 0, scrollTop };
  if (scrollTop <= 0) return start;
  let current: HTMLElement | null = null;
  for (const block of blocksIn(root)) {
    if (topInRoot(root, block) > scrollTop + 2) break;
    current = block;
  }
  if (!current) return start;
  const blockOffset = scrollTop - topInRoot(root, current);
  const { first, last } = sourceRange(current);
  const fraction = Math.max(0, blockOffset / Math.max(1, current.offsetHeight));
  const sourceLine = Math.min(last, first + Math.floor(fraction * (last - first + 1)));
  return { ...start, blockKey: blockKey(current), sourceLine, blockOffset };
}

export function restorePreviewPosition(root: HTMLElement, position: ReadingPosition, hash?: string | null) {
  const heading = (id: string) => root.querySelector<HTMLElement>("#" + CSS.escape(id));
  const target = hash ? heading(hash) : null;
  if (target) {
    root.scrollTop = topInRoot(root, target);
    return true;
  }
  if (position.sourceLine === 1 && !position.blockKey && position.scrollTop === 0) {
    root.scrollTop = 0;
    return true;
  }
  const blocks = blocksIn(root);
  const line = position.sourceLine;
  let block: HTMLElement | null = null;
  let distance = Infinity;
  for (const candidate of blocks) {
    const { first, last } = sourceRange(candidate);
    const delta = Math.max(0, first - line, line - last);
    // A source-line fingerprint cannot match a rendered Markdown block.
    if (position.mode === "preview" && position.blockKey) {
      if (delta > 100 || delta >= distance || blockKey(candidate) !== position.blockKey) continue;
    } else if (delta > 2) {
      continue;
    }
    if (delta <= distance) {
      block = candidate;
      distance = delta;
    }
  }
  if (block) {
    const { first, last } = sourceRange(block);
    const offset = position.mode === "source"
      ? Math.max(0, line - first) * block.offsetHeight / (last - first + 1)
      : position.blockOffset;
    root.scrollTop = Math.max(0, topInRoot(root, block) + offset);
    return true;
  }
  const fallback = position.headingId ? heading(position.headingId) : null;
  root.scrollTop = fallback ? topInRoot(root, fallback) : 0;
  return Boolean(fallback);
}
