import { useEffect, useLayoutEffect, useRef, useState } from "react";
import { t } from "../i18n";
import type { LightboxPayload, ResolvedLanguage } from "../types";
import { Icon } from "./Icons";

interface LightboxProps {
  payload: LightboxPayload;
  language: ResolvedLanguage;
  onClose: () => void;
  onClosedFocus?: () => void;
}

export function Lightbox({ payload, language, onClose, onClosedFocus }: LightboxProps) {
  const dialogRef = useRef<HTMLDivElement>(null);
  const stageRef = useRef<HTMLDivElement | null>(null);
  const mediaRef = useRef<HTMLElement | null>(null);
  const [scale, setScale] = useState(1);
  const [fitScale, setFitScale] = useState(1);
  const [offset, setOffset] = useState({ x: 0, y: 0 });
  const [showSource, setShowSource] = useState(false);
  const dragRef = useRef<{ x: number; y: number; ox: number; oy: number } | null>(null);
  const scaleRef = useRef(scale);
  const offsetRef = useRef(offset);
  scaleRef.current = scale;
  offsetRef.current = offset;

  const measureFit = () => {
    const stage = stageRef.current;
    const media = mediaRef.current;
    if (!stage || !media) {
      return 1;
    }
    const box = media.getBoundingClientRect();
    const width = box.width / Math.max(scaleRef.current, 0.01);
    const height = box.height / Math.max(scaleRef.current, 0.01);
    if (!width || !height) {
      return 1;
    }
    return Math.max(0.001, Math.min((stage.clientWidth - 48) / width, (stage.clientHeight - 48) / height, 1));
  };

  const applyFit = () => {
    const next = measureFit();
    setFitScale(next);
    setScale(next);
    setOffset({ x: 0, y: 0 });
  };

  const applyActual = () => {
    setScale(1);
    setOffset({ x: 0, y: 0 });
  };

  useLayoutEffect(() => {
    dialogRef.current?.focus({ preventScroll: true });
    const stage = stageRef.current;
    if (!stage) return;
    const observer = new ResizeObserver(() => {
      if (!mediaRef.current) return;
      const next = measureFit();
      setFitScale(next);
      setScale(payload.initialScale === "actual" ? 1 : next);
      setOffset({ x: 0, y: 0 });
    });
    observer.observe(stage);
    return () => observer.disconnect();
  }, [payload]);

  useEffect(() => {
    const onKey = (event: KeyboardEvent) => {
      if (event.key === "Tab") {
        const buttons = Array.from(dialogRef.current?.querySelectorAll("button") ?? []);
        const index = buttons.findIndex((button) => button === document.activeElement);
        const next = index < 0 ? (event.shiftKey ? buttons.length - 1 : 0) : index + (event.shiftKey ? -1 : 1);
        buttons[(next + buttons.length) % buttons.length]?.focus();
        event.preventDefault();
        return;
      }
      if (!["Escape", "+", "=", "-", "_", "0", "1"].includes(event.key)) return;
      event.preventDefault();
      event.stopPropagation();
      if (event.key === "Escape") {
        onClose();
        onClosedFocus?.();
      } else if (event.key === "+" || event.key === "=") {
        setScale((value) => Math.min(6, Number((value + 0.1).toFixed(2))));
      } else if (event.key === "-" || event.key === "_") {
        setScale((value) => Math.max(0.1, Number((value - 0.1).toFixed(2))));
      } else if (event.key === "0") {
        applyFit();
      } else if (event.key === "1") {
        applyActual();
      }
    };
    window.addEventListener("keydown", onKey, true);
    return () => window.removeEventListener("keydown", onKey, true);
  }, [onClose, onClosedFocus]);

  return (
    <div
      ref={dialogRef}
      role="dialog"
      aria-modal="true"
      aria-label={payload.title}
      tabIndex={-1}
      className="lightbox"
      onClick={() => {
        onClose();
        onClosedFocus?.();
      }}
    >
      <div className="lightbox-bar" onClick={(event) => event.stopPropagation()}>
        <strong>{payload.title}</strong>
        <div className="lightbox-actions">
          <button
            className="icon-btn"
            type="button"
            title={t(language, "zoomOut")}
            onClick={() => setScale((value) => Math.max(0.1, Number((value - 0.1).toFixed(2))))}
          >
            <Icon name="minus" />
          </button>
          <span className="lightbox-percent">{Math.round(scale * 100)}%</span>
          <button
            className="icon-btn"
            type="button"
            title={t(language, "zoomIn")}
            onClick={() => setScale((value) => Math.min(6, Number((value + 0.1).toFixed(2))))}
          >
            <Icon name="plus" />
          </button>
          <button type="button" onClick={applyFit}>
            {t(language, "fit")}
          </button>
          <button type="button" onClick={applyActual}>
            {t(language, "actualSize")}
          </button>
          {payload.source && (
            <button type="button" onClick={() => setShowSource((value) => !value)}>
              {showSource ? t(language, "hideSource") : t(language, "viewSource")}
            </button>
          )}
          <button
            className="icon-btn"
            type="button"
            title={t(language, "close")}
            onClick={() => {
              onClose();
              onClosedFocus?.();
            }}
          >
            <Icon name="close" />
          </button>
        </div>
      </div>
      <div
        ref={stageRef}
        className="lightbox-stage"
        onClick={(event) => event.stopPropagation()}
        onWheel={(event) => {
          if (showSource) return;
          const stage = stageRef.current;
          if (!stage) {
            return;
          }
          const rect = stage.getBoundingClientRect();
          const cx = event.clientX - rect.left - rect.width / 2;
          const cy = event.clientY - rect.top - rect.height / 2;
          const prev = scaleRef.current;
          const next = Math.min(6, Math.max(0.1, Number((prev * (event.deltaY > 0 ? 0.9 : 1.1)).toFixed(3))));
          const ratio = next / prev;
          const current = offsetRef.current;
          setScale(next);
          setOffset({
            x: cx - (cx - current.x) * ratio,
            y: cy - (cy - current.y) * ratio,
          });
        }}
        onDoubleClick={() => {
          if (showSource) return;
          if (Math.abs(scaleRef.current - fitScale) < 0.02) {
            applyActual();
          } else {
            applyFit();
          }
        }}
        onPointerDown={(event) => {
          if (showSource) return;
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
        onLostPointerCapture={() => {
          dragRef.current = null;
        }}
      >
        {showSource && payload.source ? (
          <pre className="lightbox-source">{payload.source}</pre>
        ) : payload.kind === "svg" && payload.svg ? (
          <div
            ref={(node) => {
              mediaRef.current = node;
            }}
            className="lightbox-svg"
            style={{ transform: `translate(${offset.x}px, ${offset.y}px) scale(${scale})` }}
            dangerouslySetInnerHTML={{ __html: payload.svg }}
          />
        ) : (
          <img
            ref={(node) => {
              mediaRef.current = node;
            }}
            draggable={false}
            alt={payload.title}
            src={payload.src}
            onLoad={() => {
              const next = measureFit();
              setFitScale(next);
              if (payload.initialScale !== "actual") setScale(next);
            }}
            style={{ transform: `translate(${offset.x}px, ${offset.y}px) scale(${scale})` }}
          />
        )}
      </div>
    </div>
  );
}
