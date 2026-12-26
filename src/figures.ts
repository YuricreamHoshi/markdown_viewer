import DOMPurify from "dompurify";
import { openExternal, resolveLink } from "./api";
import { t } from "./i18n";
import type { LightboxPayload, ResolvedLanguage, ToastKind } from "./types";

export interface FigureEnhanceOptions {
  fit: boolean;
  notify?: (kind: ToastKind, message: string) => void;
}

export async function enhanceFigures(
  root: HTMLElement,
  filePath: string,
  language: ResolvedLanguage,
  isCurrent: () => boolean,
  onOpen: (payload: LightboxPayload) => void,
  options: FigureEnhanceOptions,
) {
  wrapStandaloneImages(root);
  await inlineSvgImages(root, isCurrent);
  if (!isCurrent()) {
    return;
  }
  await attachFigureChrome(root, filePath, language, isCurrent, onOpen, options);
  if (!isCurrent()) return;
  attachDiagramChrome(root, language, onOpen, options);
  applyFigureFitMode(root, options.fit, language);
}

export function applyFigureFitMode(root: HTMLElement, fit: boolean, language: ResolvedLanguage) {
  const hosts = Array.from(root.querySelectorAll(".figure-block, .diagram.diagram-ready")) as HTMLElement[];
  for (const host of hosts) {
    setHostFit(host, fit, language);
  }
}


function wrapStandaloneImages(root: HTMLElement) {
  const images = Array.from(root.querySelectorAll("img"));
  for (const image of images) {
    if (image.closest(".figure-block, .diagram")) {
      continue;
    }
    const parent = image.parentElement;
    if (image.closest("a")) continue;
    const figure = document.createElement("figure");
    figure.className = "figure-block";
    if (parent?.tagName === "P" && parent.childNodes.length === 1) {
      for (const key of ["sourceLine", "sourceEnd"]) {
        if (parent.dataset[key]) figure.dataset[key] = parent.dataset[key];
      }
      parent.replaceWith(figure);
    } else {
      image.replaceWith(figure);
    }
    const original = image.dataset.originalSrc ?? image.getAttribute("src") ?? "";
    if (!original.startsWith("data:")) figure.dataset.originalSrc = original;
    figure.appendChild(image);
    if (image.alt && !image.dataset.unavailable) {
      const caption = document.createElement("figcaption");
      caption.textContent = image.alt;
      figure.appendChild(caption);
    }
  }
}

async function inlineSvgImages(
  root: HTMLElement,
  isCurrent: () => boolean,
) {
  const images = Array.from(root.querySelectorAll(".figure-block img")) as HTMLImageElement[];
  await Promise.all(
    images.map(async (image) => {
      const src = image.getAttribute("src") ?? "";
      if (!src.startsWith("data:image/svg+xml")) {
        return;
      }
      try {
        const svgText = await decodeSvg(src);
        if (!isCurrent()) return;
        if (!svgText.includes("<svg")) {
          return;
        }
        const holder = document.createElement("div");
        holder.className = "figure-svg";
        holder.innerHTML = DOMPurify.sanitize(svgText, {
          USE_PROFILES: { svg: true, svgFilters: true },
        });
        const svg = holder.querySelector("svg");
        if (!svg) return;
        rememberSvgSize(svg);
        image.replaceWith(holder);
      } catch {
        if (!isCurrent()) {
          return;
        }
        image.alt = image.alt || image.dataset.originalSrc || "SVG";
      }
    }),
  );
}

async function decodeSvg(dataUrl: string) {
  const response = await fetch(dataUrl);
  return response.text();
}

async function attachFigureChrome(
  root: HTMLElement,
  filePath: string,
  language: ResolvedLanguage,
  isCurrent: () => boolean,
  onOpen: (payload: LightboxPayload) => void,
  options: FigureEnhanceOptions,
) {
  const figures = Array.from(root.querySelectorAll(".figure-block")) as HTMLElement[];
  for (const figure of figures) {
    if (!isCurrent()) {
      return;
    }
    if (figure.querySelector(".figure-toolbar") || figure.querySelector("img[data-unavailable]")) continue;
    figure.prepend(createToolbar(language, figure, onOpen, options, false));
    const src = figure.dataset.originalSrc ?? "";
    const companion = src.replace(/\.svg($|\?)/i, ".drawio$1");
    if (companion !== src && !figure.querySelector(".figure-source")) {
      try {
        const resolved = await resolveLink(filePath, companion);
        if (!isCurrent()) {
          return;
        }
        if (resolved.exists) {
          const link = document.createElement("button");
          link.type = "button";
          link.className = "figure-source";
          link.textContent = `${t(language, "editableSource")}：${resolved.path.split(/[/\\]/).pop()}`;
          link.addEventListener("click", (event) => {
            event.preventDefault();
            event.stopPropagation();
            void openExternal(resolved.path);
          });
          figure.appendChild(link);
        }
      } catch {
        // Companion source is optional.
      }
    }
  }
}

function attachDiagramChrome(
  root: HTMLElement,
  language: ResolvedLanguage,
  onOpen: (payload: LightboxPayload) => void,
  options: FigureEnhanceOptions,
) {
  const diagrams = Array.from(root.querySelectorAll(".diagram.diagram-ready")) as HTMLElement[];
  for (const diagram of diagrams) {
    rememberSvgSize(diagram.querySelector("svg"));
    if (diagram.querySelector(".figure-toolbar")) continue;
    diagram.prepend(createToolbar(language, diagram, onOpen, options, true));
  }
}

function createToolbar(
  language: ResolvedLanguage,
  host: HTMLElement,
  onOpen: (payload: LightboxPayload) => void,
  options: FigureEnhanceOptions,
  withSource = false,
) {
  const open = (initialScale: "fit" | "actual") => {
    const image = host.querySelector("img");
    if (image?.complete && !image.naturalWidth) return;
    onOpen({ ...payloadFromFigure(host), initialScale, originId: host.dataset.figureId });
  };
  host.onclick = (event) => {
    if ((event.target as Element).closest("img, svg") && !(event.target as Element).closest("a")) open("fit");
  };
  host.onkeydown = (event) => {
    if (event.target === host && (event.key === "Enter" || event.key === " ")) {
      event.preventDefault();
      open("fit");
    }
  };
  const toolbar = document.createElement("div");
  toolbar.className = "figure-toolbar";
  const title = document.createElement("span");
  const type = host.dataset.diagramType;
  const path = host.dataset.originalSrc;
  if (type) {
    title.textContent = type === "plantuml" ? "PlantUML" : "Mermaid";
  } else {
    const name = path?.split(/[/\\]/).pop();
    title.textContent = name || host.querySelector("figcaption")?.textContent || "";
    title.title = title.textContent;
  }
  toolbar.append(title);
  const fitButton = toolButton(host.classList.contains("actual") ? t(language, "fitWidth") : t(language, "originalSize"), () => {
    const nextFit = host.classList.contains("actual");
    setHostFit(host, nextFit, language);
    fitButton.textContent = nextFit ? t(language, "originalSize") : t(language, "fitWidth");
  });
  fitButton.dataset.fitToggle = "1";
  const more = document.createElement("div");
  more.className = "figure-more";
  more.append(
    toolButton(t(language, "actualSize"), () => open("actual")),
    toolButton(t(language, "copyPng"), () => {
      void copyFigurePng(host, language, options.notify);
    }),
  );
  if (host.querySelector("svg")) {
    more.append(toolButton(t(language, "exportSvg"), () => exportFigureSvg(host)));
  }
  toolbar.append(
    toolButton(t(language, "expand"), () => open("fit")),
    fitButton,
    toolButton(t(language, "moreActions"), () => {
      more.classList.toggle("open");
    }),
    more,
  );
  if (withSource) {
    const sourceButton = toolButton(t(language, "viewSource"), () => {
      const shown = host.classList.toggle("show-source");
      sourceButton.textContent = t(language, shown ? "hideSource" : "viewSource");
      sourceButton.setAttribute("aria-expanded", String(shown));
    });
    title.after(sourceButton);
  }
  if (!host.dataset.figureId) {
    host.dataset.figureId = `figure-${Math.random().toString(36).slice(2, 8)}`;
  }
  host.tabIndex = 0;
  return toolbar;
}

function toolButton(label: string, onClick: () => void) {
  const button = document.createElement("button");
  button.type = "button";
  button.textContent = label;
  button.addEventListener("click", (event) => {
    event.preventDefault();
    event.stopPropagation();
    onClick();
  });
  return button;
}

function payloadFromFigure(host: HTMLElement): LightboxPayload {
  const svg = host.querySelector("svg");
  const image = host.querySelector("img");
  const caption =
    host.querySelector("figcaption")?.textContent ||
    image?.getAttribute("alt") ||
    host.dataset.diagramType ||
    "figure";
  const source = host.querySelector(".diagram-source")?.textContent ?? undefined;
  if (svg) {
    const clone = svg.cloneNode(true) as SVGSVGElement;
    clone.style.maxWidth = "none";
    clone.style.width = (svg.dataset.naturalWidth || svg.clientWidth) + "px";
    clone.style.height = (svg.dataset.naturalHeight || svg.clientHeight) + "px";
    return { title: caption, kind: "svg", svg: clone.outerHTML, source, initialScale: "fit" };
  }
  return {
    title: caption,
    kind: "image",
    src: image?.src,
    source,
    initialScale: "fit",
  };
}

async function copyFigurePng(
  host: HTMLElement,
  language: ResolvedLanguage,
  notify?: (kind: ToastKind, message: string) => void,
) {
  try {
    const blob = await figureToPng(host);
    if (!blob) {
      notify?.("error", t(language, "copyFailed"));
      return;
    }
    await navigator.clipboard.write([new ClipboardItem({ "image/png": blob })]);
    notify?.("success", t(language, "copied"));
  } catch {
    notify?.("error", t(language, "copyFailed"));
  }
}

function exportFigureSvg(host: HTMLElement) {
  const svg = host.querySelector("svg");
  if (!svg) {
    const image = host.querySelector("img") as HTMLImageElement | null;
    if (image?.src) {
      downloadUrl(image.src, "figure.png");
    }
    return;
  }
  const blob = new Blob([svg.outerHTML], { type: "image/svg+xml" });
  downloadUrl(URL.createObjectURL(blob), "figure.svg");
}

async function figureToPng(host: HTMLElement): Promise<Blob | null> {
  const svg = host.querySelector("svg");
  const image = host.querySelector("img") as HTMLImageElement | null;
  if (svg) {
    const xml = svg.outerHTML;
    const url = URL.createObjectURL(new Blob([xml], { type: "image/svg+xml" }));
    try {
      return await rasterize(
        url,
        svg.viewBox.baseVal.width || Number(svg.dataset.naturalWidth) || svg.clientWidth,
        svg.viewBox.baseVal.height || Number(svg.dataset.naturalHeight) || svg.clientHeight,
      );
    } finally {
      URL.revokeObjectURL(url);
    }
  }
  if (image?.src) {
    return rasterize(image.src, image.naturalWidth, image.naturalHeight);
  }
  return null;
}

function rasterize(src: string, width: number, height: number): Promise<Blob | null> {
  return new Promise((resolve) => {
    const image = new Image();
    image.onload = () => {
      const canvas = document.createElement("canvas");
      canvas.width = Math.max(1, width || image.naturalWidth);
      canvas.height = Math.max(1, height || image.naturalHeight);
      const context = canvas.getContext("2d");
      if (!context) {
        resolve(null);
        return;
      }
      context.fillStyle = "#ffffff";
      context.fillRect(0, 0, canvas.width, canvas.height);
      context.drawImage(image, 0, 0, canvas.width, canvas.height);
      canvas.toBlob((blob) => resolve(blob), "image/png");
    };
    image.onerror = () => resolve(null);
    image.src = src;
  });
}

function rememberSvgSize(svg: SVGSVGElement | null) {
  if (!svg) {
    return;
  }
  const box = svg.viewBox?.baseVal;
  const width = box?.width || Number(svg.getAttribute("width")) || svg.clientWidth;
  const height = box?.height || Number(svg.getAttribute("height")) || svg.clientHeight || width;
  if (width) {
    svg.dataset.naturalWidth = String(width);
    svg.dataset.naturalHeight = String(height);
  }
}

function setHostFit(host: HTMLElement, fit: boolean, language: ResolvedLanguage) {
  host.classList.toggle("fit", fit);
  host.classList.toggle("actual", !fit);
  const svg = host.querySelector("svg");
  if (svg) {
    rememberSvgSize(svg);
    if (fit) {
      if (!svg.hasAttribute("viewBox") && svg.dataset.naturalWidth && svg.dataset.naturalHeight) {
        svg.setAttribute("viewBox", `0 0 ${svg.dataset.naturalWidth} ${svg.dataset.naturalHeight}`);
      }
      svg.style.maxWidth = "100%";
      svg.style.height = "auto";
      svg.style.width = svg.dataset.naturalWidth ? svg.dataset.naturalWidth + "px" : "100%";
    } else {
      const width = svg.dataset.naturalWidth;
      const height = svg.dataset.naturalHeight;
      if (width) {
        svg.setAttribute("width", width);
      }
      if (height) {
        svg.setAttribute("height", height);
      }
      svg.style.maxWidth = "none";
      svg.style.width = "";
      svg.style.height = "";
    }
  }
  const toggle = host.querySelector("[data-fit-toggle]");
  if (toggle) {
    toggle.textContent = fit ? t(language, "originalSize") : t(language, "fitWidth");
  }
}

function downloadUrl(url: string, filename: string) {
  const link = document.createElement("a");
  link.href = url;
  link.download = filename;
  link.click();
}
