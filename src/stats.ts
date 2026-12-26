import type { ResolvedLanguage } from "./types";

export interface ReadingStats {
  cjk: number;
  words: number;
  minutes: number;
  total: number;
}

export function readingStats(source: string): ReadingStats {
  let text = source.replace(/```[\s\S]*?```/g, " ").replace(/~~~[\s\S]*?~~~/g, " ");
  text = text.replace(/`[^`\n]+`/g, " ");
  const cjk = (text.match(/\p{Script=Han}/gu) ?? []).length;
  const words = text
    .replace(/\p{Script=Han}/gu, " ")
    .split(/[^A-Za-z0-9]+/)
    .filter(Boolean).length;
  const minutes = Math.max(1, Math.round(cjk / 400 + words / 200));
  return { cjk, words, minutes, total: cjk + words };
}

export function formatReadingStats(language: ResolvedLanguage, stats: ReadingStats): string {
  if (language === "zh") {
    const count =
      stats.total >= 10000
        ? `${(stats.total / 10000).toFixed(1).replace(/\.0$/, "")} 万字`
        : `${stats.total} 字`;
    return `${count} · 约 ${stats.minutes} 分钟`;
  }
  const count = stats.total >= 1000 ? `${(stats.total / 1000).toFixed(1).replace(/\.0$/, "")}k` : `${stats.total}`;
  return `${count} words · ~${stats.minutes} min`;
}

export function formatClock(date: Date) {
  return `${String(date.getHours()).padStart(2, "0")}:${String(date.getMinutes()).padStart(2, "0")}`;
}
