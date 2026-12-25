const SKIP_SELECTOR = ".diagram-source, .figure-toolbar, .find-skip";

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

export function applyFind(root: HTMLElement, query: string, currentIndex: number): FindResult {
  clearFindMarks(root);
  const needle = query.trim();
  if (!needle) {
    return { total: 0, current: 0 };
  }

  const lower = needle.toLowerCase();
  const walker = document.createTreeWalker(root, NodeFilter.SHOW_TEXT, {
    acceptNode(node) {
      const parent = node.parentElement;
      if (!parent || parent.closest(SKIP_SELECTOR)) {
        return NodeFilter.FILTER_REJECT;
      }
      if (!node.textContent || !node.textContent.toLowerCase().includes(lower)) {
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
    total += wrapMatches(node, needle, total);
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

function wrapMatches(node: Text, query: string, startIndex: number): number {
  const text = node.textContent ?? "";
  const lower = text.toLowerCase();
  const needle = query.toLowerCase();
  const fragments: Array<string | HTMLElement> = [];
  let cursor = 0;
  let found = 0;

  while (cursor < text.length) {
    const index = lower.indexOf(needle, cursor);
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
    cursor = index + needle.length;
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
