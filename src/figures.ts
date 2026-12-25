import DOMPurify from "dompurify";
import { openExternal, readImageDataUrl, resolveLink } from "./api";
import { t } from "./i18n";
import type { LightboxPayload, ResolvedLanguage } from "./types";

export async function enhanceFigures(
  root: HTMLElement,
  filePath: string,
  language: ResolvedLanguage,
  isCurrent: () => boolean,
  onOpen: (payload: LightboxPayload) => void,
) {
  wrapStandaloneImages(root);
  await inlineSvgImages(root, filePath, isCurrent);
  if (!isCurrent()) {
    return;
  }
  await attachFigureChrome(root, filePath, language, isCurrent, onOpen);
  attachDiagramChrome(root, language, onOpen);
}

function wrapStandaloneImages(root: HTMLElement) {
  const images = Array.from(root.querySelectorAll("img"));
  for (const image of images) {
    if (image.closest(".figure-block, .diagram")) {
      continue;
    }
    const parent = image.parentElement;
    const figure = document.createElement("figure");
    figure.className = "figure-block";
    if (parent?.tagName === "P" && parent.childNodes.length === 1) {
      parent.replaceWith(figure);
    } else {
      image.replaceWith(figure);
    }
    figure.appendChild(image);
    if (image.alt) {
      const caption = document.createElement("figcaption");
      caption.textContent = image.alt;
      figure.appendChild(caption);
    }
  }
}

async function inlineSvgImages(
  root: HTMLElement,
  filePath: string,
  isCurrent: () => boolean,
) {
  const images = Array.from(root.querySelectorAll(".figure-block img")) as HTMLImageElement[];
  await Promise.all(
    images.map(async (image) => {
      const src = image.getAttribute("src") ?? "";
      if (!/\.svg($|\?)/i.test(src) && !src.startsWith("data:image/svg+xml")) {
        return;
      }
      try {
        const dataUrl = /^(https?:|data:)/i.test(src)
          ? src
          : await readImageDataUrl(filePath, src);
        if (!isCurrent()) {
          return;
        }
        const svgText = await decodeSvg(dataUrl);
        if (!svgText.includes("<svg")) {
          image.src = dataUrl;
          return;
        }
        const holder = document.createElement("div");
        holder.className = "figure-svg";
        holder.innerHTML = DOMPurify.sanitize(svgText, {
          USE_PROFILES: { svg: true, svgFilters: true },
        });
        normalizeSvgSize(holder.querySelector("svg"));
        image.replaceWith(holder);
      } catch {
        if (!isCurrent()) {
          return;
        }
        image.alt = image.alt || src;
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
) {
  const figures = Array.from(root.querySelectorAll(".figure-block")) as HTMLElement[];
  for (const figure of figures) {
    if (!isCurrent()) {
      return;
    }
    if (!figure.querySelector(".figure-toolbar")) {
      figure.appendChild(createToolbar(language, figure, onOpen));
    }
    const image = figure.querySelector("img") as HTMLImageElement | null;
    const src = image?.getAttribute("src") ?? "";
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
    figure.addEventListener("click", (event) => {
      const target = event.target as HTMLElement;
      if (target.closest(".figure-toolbar, .figure-source, a")) {
        return;
      }
      onOpen(payloadFromFigure(figure));
    });
  }
}

function attachDiagramChrome(
  root: HTMLElement,
  language: ResolvedLanguage,
  onOpen: (payload: LightboxPayload) => void,
) {
  const diagrams = Array.from(root.querySelectorAll(".diagram.diagram-ready")) as HTMLElement[];
  for (const diagram of diagrams) {
    normalizeSvgSize(diagram.querySelector("svg"));
    if (!diagram.querySelector(".figure-toolbar")) {
      diagram.appendChild(createToolbar(language, diagram, onOpen, true));
    }
    diagram.addEventListener("dblclick", () => {
      onOpen(payloadFromFigure(diagram));
    });
  }
}

function createToolbar(
  language: ResolvedLanguage,
  host: HTMLElement,
  onOpen: (payload: LightboxPayload) => void,
  withSource = false,
) {
  const toolbar = document.createElement("div");
  toolbar.className = "figure-toolbar";
  toolbar.append(
    toolButton(t(language, "expand"), () => onOpen(payloadFromFigure(host))),
    toolButton(t(language, "actualSize"), () => onOpen({ ...payloadFromFigure(host), title: `${payloadFromFigure(host).title} · 1:1` })),
    toolButton(t(language, "copyPng"), () => {
      void copyFigurePng(host);
    }),
    toolButton(t(language, "exportSvg"), () => exportFigureSvg(host)),
  );
  if (withSource) {
    toolbar.append(
      toolButton(t(language, "viewSource"), () => {
        host.classList.toggle("show-source");
      }),
    );
  }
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
    return { title: caption, kind: "svg", svg: svg.outerHTML, source };
  }
  return {
    title: caption,
    kind: "image",
    src: image?.currentSrc || image?.src,
    source,
  };
}

async function copyFigurePng(host: HTMLElement) {
  const blob = await figureToPng(host);
  if (!blob) {
    return;
  }
  await navigator.clipboard.write([new ClipboardItem({ "image/png": blob })]);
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
      return await rasterize(url, svg.viewBox.baseVal.width || svg.clientWidth, svg.viewBox.baseVal.height || svg.clientHeight);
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

function normalizeSvgSize(svg: SVGSVGElement | null) {
  if (!svg) {
    return;
  }
  const box = svg.viewBox?.baseVal;
  if (box?.width) {
    svg.setAttribute("width", String(box.width));
    svg.setAttribute("height", String(box.height || box.width));
  }
  svg.style.maxWidth = "none";
}

function downloadUrl(url: string, filename: string) {
  const link = document.createElement("a");
  link.href = url;
  link.download = filename;
  link.click();
}
