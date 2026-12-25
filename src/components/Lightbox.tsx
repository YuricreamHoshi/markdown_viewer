import { useEffect, useRef, useState } from "react";
import { t } from "../i18n";
import type { LightboxPayload, ResolvedLanguage } from "../types";

interface LightboxProps {
  payload: LightboxPayload;
  language: ResolvedLanguage;
  onClose: () => void;
}

export function Lightbox({ payload, language, onClose }: LightboxProps) {
  const stageRef = useRef<HTMLDivElement | null>(null);
  const [scale, setScale] = useState(payload.title.endsWith("1:1") ? 1 : 0.92);
  const [offset, setOffset] = useState({ x: 0, y: 0 });
  const [showSource, setShowSource] = useState(false);
  const dragRef = useRef<{ x: number; y: number; ox: number; oy: number } | null>(null);

  useEffect(() => {
    const onKey = (event: KeyboardEvent) => {
      if (event.key === "Escape") {
        onClose();
      }
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [onClose]);

  const reset = () => {
    setScale(1);
    setOffset({ x: 0, y: 0 });
  };

  return (
    <div className="lightbox" onClick={onClose}>
      <div className="lightbox-bar" onClick={(event) => event.stopPropagation()}>
        <strong>{payload.title}</strong>
        <div className="lightbox-actions">
          <button type="button" onClick={() => setScale((value) => Math.min(6, value + 0.2))}>
            {t(language, "zoomIn")}
          </button>
          <button type="button" onClick={() => setScale((value) => Math.max(0.2, value - 0.2))}>
            {t(language, "zoomOut")}
          </button>
          <button type="button" onClick={reset}>
            {t(language, "actualSize")}
          </button>
          {payload.source && (
            <button type="button" onClick={() => setShowSource((value) => !value)}>
              {showSource ? t(language, "hideSource") : t(language, "viewSource")}
            </button>
          )}
          <button type="button" onClick={onClose}>
            {t(language, "close")}
          </button>
        </div>
      </div>
      <div
        ref={stageRef}
        className="lightbox-stage"
        onClick={(event) => event.stopPropagation()}
        onWheel={(event) => {
          event.preventDefault();
          const delta = event.deltaY > 0 ? -0.12 : 0.12;
          setScale((value) => Math.min(6, Math.max(0.2, Number((value + delta).toFixed(2)))));
        }}
        onDoubleClick={reset}
        onPointerDown={(event) => {
          dragRef.current = { x: event.clientX, y: event.clientY, ox: offset.x, oy: offset.y };
          (event.currentTarget as HTMLElement).setPointerCapture(event.pointerId);
        }}
        onPointerMove={(event) => {
          const drag = dragRef.current;
          if (!drag) {
            return;
          }
          setOffset({
            x: drag.ox + event.clientX - drag.x,
            y: drag.oy + event.clientY - drag.y,
          });
        }}
        onPointerUp={() => {
          dragRef.current = null;
        }}
      >
        {showSource && payload.source ? (
          <pre className="lightbox-source">{payload.source}</pre>
        ) : payload.kind === "svg" && payload.svg ? (
          <div
            className="lightbox-svg"
            style={{ transform: `translate(${offset.x}px, ${offset.y}px) scale(${scale})` }}
            dangerouslySetInnerHTML={{ __html: payload.svg }}
          />
        ) : (
          <img
            alt={payload.title}
            src={payload.src}
            style={{ transform: `translate(${offset.x}px, ${offset.y}px) scale(${scale})` }}
          />
        )}
      </div>
    </div>
  );
}
