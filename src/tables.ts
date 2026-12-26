import { t, tFill } from "./i18n";
import type { ResolvedLanguage } from "./types";

export function enhanceTables(root: HTMLElement, language: ResolvedLanguage) {
  for (const wrap of root.querySelectorAll<HTMLElement>(".table-wrap")) {
    const table = wrap.querySelector("table");
    const scroller = wrap.querySelector<HTMLElement>(".table-scroll");
    const button = wrap.querySelector("[data-copy-table]");
    if (button) button.textContent = t(language, "copyTable");
    if (!table || !scroller) continue;

    const summary = wrap.querySelector(".table-meta span");
    if (summary) {
      summary.textContent = tFill(language, "tableSummary", {
        rows: String(table.rows.length - 1),
        cols: String(table.rows[0]?.cells.length ?? 0),
      });
    }

    const heading = table.rows[0]?.cells[0]?.textContent?.trim() ?? "";
    const isLabel = /^(参数|字段|属性|名称|选项|键|变量|标识|项目|指标|parameter|param|field|property|name|option|key|variable|id|metric)/i.test(heading);
    wrap.classList.toggle("is-long", table.rows.length > 8);
    wrap.classList.toggle("pin-first", isLabel);
    const hint = wrap.querySelector(".table-hint") ?? document.createElement("div");
    hint.className = "table-hint find-skip";
    hint.textContent = t(language, "tableScrollHint");
    if (!hint.parentNode) wrap.append(hint);
    if (!observed.has(wrap)) {
      const observer = new ResizeObserver(() => {
        const overflowing = table.scrollWidth > scroller.clientWidth + 1;
        hint.toggleAttribute("hidden", !overflowing);
        scroller.tabIndex = overflowing || scroller.scrollHeight > scroller.clientHeight ? 0 : -1;
      });
      observer.observe(scroller);
      observer.observe(table);
      observed.add(wrap);
    }
  }
}

const observed = new WeakSet<HTMLElement>();

export function tableText(table: HTMLTableElement) {
  return Array.from(table.rows)
    .map((row) =>
      Array.from(row.cells)
        .map((cell) => cell.textContent?.replace(/\s+/g, " ").trim() ?? "")
        .join("\t"),
    )
    .join("\n");
}
