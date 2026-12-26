import { t } from "../i18n";
import type { ResolvedLanguage } from "../types";

interface StatusBarProps {
  language: ResolvedLanguage;
  path: string | null;
  encoding: string;
  statsLabel: string;
  fontScale: number;
  reloadLabel: string | null;
  reloadFresh: boolean;
  onCopyPath: () => void;
  onResetFont: () => void;
  onContextMenu: (event: React.MouseEvent) => void;
}

export function StatusBar({
  language,
  path,
  encoding,
  statsLabel,
  fontScale,
  reloadLabel,
  reloadFresh,
  onCopyPath,
  onResetFont,
  onContextMenu,
}: StatusBarProps) {
  return (
    <footer className="status-bar">
      <button
        className="status-path"
        title={path ?? ""}
        disabled={!path}
        onClick={onCopyPath}
        onContextMenu={onContextMenu}
      >
        {path ?? t(language, "appName")}
      </button>
      {path && <span className="status-item">{encoding}</span>}
      {path && <span className="status-item">{statsLabel}</span>}
      <button className="status-item status-font" onClick={onResetFont} title={t(language, "fontSize")}>
        {Math.round(fontScale * 100)}%
      </button>
      {reloadLabel && (
        <span className={`status-item status-reload ${reloadFresh ? "fresh" : ""}`}>{reloadLabel}</span>
      )}
    </footer>
  );
}
