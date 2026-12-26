import {
  checkPlantumlDeps,
  readImageDataUrl,
  renderPlantuml,
} from "./api";
import { t } from "./i18n";
import type { PlantumlDeps, ResolvedLanguage, ResolvedTheme } from "./types";

type MermaidApi = typeof import("mermaid").default;

interface CachedSvg {
  id: string;
  svg: string;
}

const PRELOAD_TYPES = ["flowchart", "sequence", "state", "er"];
const MAX_CACHE = 200;

const svgCache = new Map<string, CachedSvg>();
let mermaidModule: Promise<MermaidApi> | null = null;
let mermaidReady: Promise<MermaidApi> | null = null;
let initializedTheme: ResolvedTheme | null = null;
let renderSerial = 0;
let plantumlDepsPromise: Promise<PlantumlDeps> | null = null;

function mermaidTheme(theme: ResolvedTheme) {
  return theme === "dark" ? "dark" : "default";
}

function cacheKey(theme: ResolvedTheme, source: string) {
  return `${theme}\0${source}`;
}

function rememberSvg(theme: ResolvedTheme, source: string, id: string, svg: string) {
  const key = cacheKey(theme, source);
  if (svgCache.size >= MAX_CACHE && !svgCache.has(key)) {
    const oldest = svgCache.keys().next().value;
    if (oldest) {
      svgCache.delete(oldest);
    }
  }
  svgCache.set(key, { id, svg });
}

function retargetSvg(svg: string, fromId: string, toId: string) {
  return fromId === toId ? svg : svg.split(fromId).join(toId);
}

function nextRenderId() {
  renderSerial += 1;
  return `mermaid-${renderSerial}`;
}

function loadMermaid(): Promise<MermaidApi> {
  if (!mermaidModule) {
    mermaidModule = import("mermaid").then((mod) => mod.default);
  }
  return mermaidModule;
}

function preloadTypeName(detected: string) {
  const lower = detected.toLowerCase();
  if (lower.startsWith("flowchart")) {
    return "flowchart";
  }
  if (lower.startsWith("sequence")) {
    return "sequence";
  }
  if (lower.startsWith("state")) {
    return "state";
  }
  if (lower === "er" || lower.startsWith("er")) {
    return "er";
  }
  return lower.replace(/-v2$/, "").replace(/diagram$/, "");
}

export async function prepareMermaid(theme: ResolvedTheme): Promise<void> {
  const mermaid = await loadMermaid();
  if (initializedTheme !== theme) {
    mermaid.initialize({
      startOnLoad: false,
      securityLevel: "strict",
      theme: mermaidTheme(theme),
    });
    initializedTheme = theme;
    mermaidReady = mermaid
      .preload({
        types: PRELOAD_TYPES,
        themes: theme === "dark" ? ["dark"] : [],
      })
      .then(() => mermaid)
      .catch(() => mermaid);
  }
  await (mermaidReady ?? Promise.resolve(mermaid));
}

function diagramSource(node: HTMLElement) {
  return node.querySelector(".diagram-source")?.textContent ?? "";
}

function diagramNodes(root: HTMLElement, type: "mermaid" | "plantuml") {
  return Array.from(
    root.querySelectorAll(`[data-diagram-type="${type}"]`),
  ) as HTMLElement[];
}

function fillDiagram(
  node: HTMLElement,
  html: string,
  theme: ResolvedTheme | null,
  ready: boolean,
) {
  const source = diagramSource(node);
  node.classList.remove("diagram-placeholder");
  node.classList.toggle("diagram-ready", ready);
  node.classList.toggle("diagram-failed", !ready);
  if (theme) {
    node.dataset.renderedTheme = theme;
  }
  node.innerHTML = `${html}<pre class="diagram-source">${escapeHtml(source)}</pre>`;
}

function showFailure(nodes: HTMLElement[], language: ResolvedLanguage, error: unknown) {
  for (const node of nodes) {
    fillDiagram(
      node,
      `<p class="diagram-error">${escapeHtml(t(language, "diagramUnavailable"))}</p><button type="button" data-retry-diagram>${escapeHtml(t(language, "retryDiagram"))}</button><pre>${escapeHtml(diagramSource(node))}</pre><p>${escapeHtml(String(error))}</p>`,
      null,
      false,
    );
  }
}

export async function loadPreviewImages(
  root: HTMLElement,
  filePath: string,
  isCurrent: () => boolean,
) {
  const images = Array.from(root.querySelectorAll("img"));
  await Promise.all(
    images.map(async (image) => {
      const src = image.dataset.originalSrc ?? image.getAttribute("src");
      if (!src || /^(https?:|data:)/i.test(src) || image.src.startsWith("data:") || image.closest(".diagram")) {
        return;
      }
      try {
        const dataUrl = await readImageDataUrl(filePath, src);
        if (!isCurrent()) {
          return;
        }
        image.dataset.originalSrc = src;
        delete image.dataset.unavailable;
        image.src = dataUrl;
      } catch {
        if (!isCurrent()) {
          return;
        }
        image.alt = image.alt || src;
        image.dataset.unavailable = "true";
      }
    }),
  );
}

export async function renderMermaidDiagrams(
  root: HTMLElement,
  theme: ResolvedTheme,
  language: ResolvedLanguage,
  isCurrent: () => boolean,
  retry?: HTMLElement,
) {
  const nodes = retry ? [retry] : diagramNodes(root, "mermaid");
  if (nodes.length === 0) {
    return;
  }

  try {
    await prepareMermaid(theme);
  } catch (error) {
    if (isCurrent()) showFailure(nodes, language, error);
    return;
  }
  if (!isCurrent()) {
    return;
  }

  const mermaid = await loadMermaid();
  const pendingSources = nodes
    .filter((node) => node.dataset.renderedTheme !== theme || !node.classList.contains("diagram-ready"))
    .map((node) => diagramSource(node));

  const extraTypes = new Set<string>();
  for (const source of pendingSources) {
    try {
      extraTypes.add(preloadTypeName(mermaid.detectType(source)));
    } catch {
      // Unknown types still go through mermaid.render.
    }
  }
  if (extraTypes.size > 0) {
    try {
      await mermaid.preload({
        types: Array.from(extraTypes),
        themes: theme === "dark" ? ["dark"] : [],
      });
    } catch {
      // mermaid.render loads any remaining diagram chunks on demand.
    }
  }

  for (const node of nodes) {
    if (!isCurrent()) {
      return;
    }
    if (node.dataset.renderedTheme === theme && node.classList.contains("diagram-ready")) {
      continue;
    }
    const source = diagramSource(node);
    const cached = svgCache.get(cacheKey(theme, source));
    try {
      let svg: string;
      let bindFunctions: ((element: Element) => void) | undefined;
      if (cached) {
        svg = retargetSvg(cached.svg, cached.id, nextRenderId());
      } else {
        const id = nextRenderId();
        const rendered = await mermaid.render(id, source);
        if (!isCurrent()) {
          return;
        }
        svg = rendered.svg;
        bindFunctions = rendered.bindFunctions;
        rememberSvg(theme, source, id, svg);
      }
      fillDiagram(node, svg, theme, true);
      bindFunctions?.(node);
    } catch (err) {
      if (!isCurrent()) {
        return;
      }
      fillDiagram(
        node,
        `<p class="diagram-error">${escapeHtml(t(language, "diagramUnavailable"))}</p><button type="button" data-retry-diagram>${escapeHtml(t(language, "retryDiagram"))}</button><pre>${escapeHtml(source)}</pre><p>${escapeHtml(String(err))}</p>`,
        theme,
        false,
      );
    }
  }
}

function plantumlDeps() {
  if (!plantumlDepsPromise) {
    plantumlDepsPromise = checkPlantumlDeps().finally(() => {
      plantumlDepsPromise = null;
    });
  }
  return plantumlDepsPromise;
}

export async function renderPlantumlDiagrams(
  root: HTMLElement,
  language: ResolvedLanguage,
  isCurrent: () => boolean,
  retry?: HTMLElement,
) {
  const nodes = retry ? [retry] : diagramNodes(root, "plantuml").filter(
    (node) => !node.classList.contains("diagram-ready"),
  );
  if (nodes.length === 0) {
    return;
  }

  let deps: Awaited<ReturnType<typeof plantumlDeps>>;
  try {
    deps = await plantumlDeps();
  } catch (error) {
    if (isCurrent()) showFailure(nodes, language, error);
    return;
  }
  if (!isCurrent()) {
    return;
  }

  for (const node of nodes) {
    if (!isCurrent()) {
      return;
    }
    const source = diagramSource(node);
    if (!deps.jar || !deps.java || !deps.graphviz) {
      const reason = !deps.jar
        ? t(language, "plantumlJar")
        : !deps.java
          ? t(language, "plantumlJava")
          : t(language, "plantumlGraphviz");
      fillDiagram(
        node,
        `<p class="diagram-error">${escapeHtml(t(language, "diagramUnavailable"))}</p><p>${escapeHtml(reason)}</p><button type="button" data-retry-diagram>${escapeHtml(t(language, "retryDiagram"))}</button><pre>${escapeHtml(source)}</pre>`,
        null,
        false,
      );
      continue;
    }
    try {
      const svg = await renderPlantuml(source);
      if (!isCurrent()) {
        return;
      }
      fillDiagram(node, svg, null, true);
    } catch (err) {
      if (!isCurrent()) {
        return;
      }
      fillDiagram(
        node,
        `<p class="diagram-error">${escapeHtml(t(language, "diagramUnavailable"))}</p><button type="button" data-retry-diagram>${escapeHtml(t(language, "retryDiagram"))}</button><pre>${escapeHtml(source)}</pre><p>${escapeHtml(String(err))}</p>`,
        null,
        false,
      );
    }
  }
}

export function escapeHtml(value: string) {
  return value
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;");
}
