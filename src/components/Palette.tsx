import { useEffect, useMemo, useRef, useState } from "react";
import { t } from "../i18n";
import type { ResolvedLanguage } from "../types";

export interface PaletteItem {
  id: string;
  title: string;
  subtitle?: string;
  indent?: number;
}

interface PaletteProps {
  language: ResolvedLanguage;
  placeholder: string;
  items: PaletteItem[];
  onClose: () => void;
  onConfirm: (item: PaletteItem, openNew: boolean) => void;
}

export function Palette({ language, placeholder, items, onClose, onConfirm }: PaletteProps) {
  const [query, setQuery] = useState("");
  const [index, setIndex] = useState(0);
  const inputRef = useRef<HTMLInputElement | null>(null);

  const filtered = useMemo(() => {
    const needle = query.trim().toLowerCase();
    if (!needle) {
      return items;
    }
    return items
      .map((item) => ({ item, score: fuzzyScore(`${item.title} ${item.subtitle ?? ""}`, needle) }))
      .filter((entry) => entry.score !== null)
      .sort((left, right) => (right.score ?? 0) - (left.score ?? 0))
      .map((entry) => entry.item);
  }, [items, query]);

  useEffect(() => {
    inputRef.current?.focus();
  }, []);

  useEffect(() => {
    setIndex(0);
  }, [query]);

  const current = filtered[Math.min(index, Math.max(0, filtered.length - 1))];

  return (
    <div className="modal-backdrop" onClick={onClose}>
      <div
        className="palette"
        onClick={(event) => event.stopPropagation()}
        onKeyDown={(event) => {
          if (event.key === "Escape") {
            event.preventDefault();
            onClose();
          } else if (event.key === "ArrowDown") {
            event.preventDefault();
            setIndex((value) => Math.min(filtered.length - 1, value + 1));
          } else if (event.key === "ArrowUp") {
            event.preventDefault();
            setIndex((value) => Math.max(0, value - 1));
          } else if (event.key === "Enter" && current) {
            event.preventDefault();
            onConfirm(current, event.ctrlKey || event.metaKey);
          }
        }}
      >
        <input
          ref={inputRef}
          value={query}
          placeholder={placeholder}
          onChange={(event) => setQuery(event.target.value)}
        />
        <div className="palette-list">
          {filtered.length === 0 && <div className="palette-empty">{t(language, "paletteEmpty")}</div>}
          {filtered.map((item, itemIndex) => (
            <button
              key={item.id}
              className={`palette-item ${itemIndex === index ? "active" : ""}`}
              style={{ paddingLeft: 12 + (item.indent ?? 0) * 12 }}
              onMouseEnter={() => setIndex(itemIndex)}
              onClick={(event) => onConfirm(item, event.ctrlKey || event.metaKey)}
            >
              <span>{item.title}</span>
              {item.subtitle && <small>{item.subtitle}</small>}
            </button>
          ))}
        </div>
      </div>
    </div>
  );
}

function fuzzyScore(text: string, query: string) {
  const haystack = text.toLowerCase();
  if (haystack.includes(query)) {
    return 100 - haystack.indexOf(query);
  }
  let cursor = 0;
  for (const char of query) {
    cursor = haystack.indexOf(char, cursor);
    if (cursor < 0) {
      return null;
    }
    cursor += 1;
  }
  return 10;
}
