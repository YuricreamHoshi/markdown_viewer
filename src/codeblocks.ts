import { t } from "./i18n";
import type { ResolvedLanguage } from "./types";

const FOLD_LINES = 18;

export function enhanceCodeBlocks(root: HTMLElement, language: ResolvedLanguage, wrap: boolean) {
  for (const block of root.querySelectorAll<HTMLElement>(".code-block")) {
    const code = block.querySelector("pre:not(.code-raw) > code");
    if (code && !code.querySelector(".code-line")) {
      const rows = numberedLines(code);
      code.replaceChildren(...rows);
      block.classList.toggle("is-folded", rows.length > FOLD_LINES);
      const fold = block.querySelector<HTMLButtonElement>("[data-fold]");
      if (fold) fold.hidden = rows.length <= FOLD_LINES;
    }
    const wrapButton = block.querySelector("[data-wrap]");
    const copy = block.querySelector("[data-copy]");
    if (wrapButton) wrapButton.textContent = t(language, "codeWrap");
    if (copy) copy.textContent = t(language, "copy");
    const fold = block.querySelector<HTMLElement>("[data-fold]");
    if (fold) {
      fold.dataset.expand = t(language, "codeFold");
      fold.dataset.collapse = t(language, "codeUnfold");
      setCodeFold(block, block.classList.contains("is-folded"));
    }
  }
  setCodeWrap(root, wrap);
}

// A syntax token may span several lines. Recreate its ancestor spans on each
// continuation, traversing the highlighted DOM just once.
function numberedLines(code: Element) {
  const rows: HTMLElement[] = [];
  let body: HTMLElement;
  function startLine() {
    const row = document.createElement("span");
    row.className = "code-line";
    const gutter = document.createElement("span");
    gutter.className = "code-gutter";
    gutter.setAttribute("aria-hidden", "true");
    gutter.textContent = String(rows.length + 1);
    body = document.createElement("span");
    body.className = "code-text";
    row.append(gutter, body);
    rows.push(row);
  }
  startLine();
  const walker = document.createTreeWalker(code, NodeFilter.SHOW_TEXT);
  while (walker.nextNode()) {
    const node = walker.currentNode;
    const parts = (node.textContent ?? "").split("\n");
    for (const [index, part] of parts.entries()) {
      if (index > 0) startLine();
      if (!part) continue;
      let fragment: Node = document.createTextNode(part);
      for (let parent = node.parentElement; parent && parent !== code; parent = parent.parentElement) {
        const clone = parent.cloneNode(false);
        clone.appendChild(fragment);
        fragment = clone;
      }
      body!.append(fragment);
    }
  }
  if (rows.length > 1 && code.textContent?.endsWith("\n")) rows.pop();
  return rows;
}

export function setCodeFold(block: Element, folded: boolean) {
  block.classList.toggle("is-folded", folded);
  const button = block.querySelector<HTMLElement>("[data-fold]");
  if (button) {
    button.textContent = (folded ? button.dataset.expand : button.dataset.collapse) ?? "";
    button.setAttribute("aria-expanded", String(!folded));
  }
}

export function setCodeWrap(root: HTMLElement, wrap: boolean) {
  for (const block of root.querySelectorAll(".code-block")) {
    block.classList.toggle("is-wrapped", wrap);
    block.querySelector("[data-wrap]")?.setAttribute("aria-pressed", String(wrap));
  }
}

export function rawCode(block: Element) {
  return block.querySelector(".code-raw")?.textContent ?? "";
}
