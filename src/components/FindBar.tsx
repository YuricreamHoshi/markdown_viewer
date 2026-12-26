import { Icon } from "./Icons";
import { t, tCount } from "../i18n";
import type { ResolvedLanguage } from "../types";

interface FindBarProps {
  language: ResolvedLanguage;
  query: string;
  current: number;
  total: number;
  caseSensitive: boolean;
  wholeWord: boolean;
  onQuery: (value: string) => void;
  onToggleCase: () => void;
  onToggleWord: () => void;
  onNext: () => void;
  onPrev: () => void;
  onClose: () => void;
}

export function FindBar({
  language,
  query,
  current,
  total,
  caseSensitive,
  wholeWord,
  onQuery,
  onToggleCase,
  onToggleWord,
  onNext,
  onPrev,
  onClose,
}: FindBarProps) {
  return (
    <div className="find-overlay">
      <input
        autoFocus
        value={query}
        placeholder={t(language, "findPlaceholder")}
        onChange={(event) => onQuery(event.target.value)}
        onKeyDown={(event) => {
          if (event.key === "Enter") {
            event.preventDefault();
            if (event.shiftKey) {
              onPrev();
            } else {
              onNext();
            }
          }
        }}
      />
      <button
        className={`find-toggle ${caseSensitive ? "active" : ""}`}
        title={t(language, "findCase")}
        aria-pressed={caseSensitive}
        onClick={onToggleCase}
      >
        Aa
      </button>
      <button
        className={`find-toggle ${wholeWord ? "active" : ""}`}
        title={t(language, "findWord")}
        aria-pressed={wholeWord}
        onClick={onToggleWord}
      >
        ab|
      </button>
      <span className="find-count">{tCount(language, current, total)}</span>
      <button className="icon-btn" onClick={onPrev} title={`${t(language, "findPrev")} (Shift+F3)`}>
        ↑
      </button>
      <button className="icon-btn" onClick={onNext} title={`${t(language, "findNext")} (F3)`}>
        ↓
      </button>
      <button className="icon-btn" onClick={onClose} title={t(language, "close")}>
        <Icon name="close" />
      </button>
    </div>
  );
}
