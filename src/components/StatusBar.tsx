import { Icon } from "./Icons";
import { t } from "../i18n";
import type { ResolvedLanguage } from "../types";

interface StatusBarProps {
  language: ResolvedLanguage;
  path: string | null;
  heading: string | null;
  encoding: string;
  statsLabel: string;
  progress: number;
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
  heading,
  encoding,
  statsLabel,
  progress,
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
        title={path ? `${t(language, "copyPath")} · ${path}` : undefined}
        disabled={!path}
        onClick={onCopyPath}
        onContextMenu={onContextMenu}
      >
        <Icon name="file" />
        <span>{path ?? t(language, "appName")}</span>
      </button>
      {heading && <span className="status-item status-heading" title={heading}>{heading}</span>}
      {path && <span className="status-item">{encoding}</span>}
      {path && <span className="status-item status-stats">{statsLabel}</span>}
      {path && <span className="status-item status-progress" title={t(language, "readingProgress")}>{Math.round(progress * 100)}%</span>}
      <button className="status-item status-font" onClick={onResetFont} title={t(language, "resetFont")}>
        Aa {Math.round(fontScale * 100)}%
      </button>
      {reloadLabel && (
        <span className={`status-item status-reload ${reloadFresh ? "fresh" : ""}`}>{reloadLabel}</span>
      )}
    </footer>
  );
}
