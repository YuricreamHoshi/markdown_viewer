import { t, type MessageKey } from "./i18n";
import type { ResolvedLanguage } from "./types";

export type ShortcutGroup = "file" | "nav" | "view" | "find";

export interface ShortcutDef {
  id: string;
  group: ShortcutGroup;
  keys: string;
  label: MessageKey;
}

export const SHORTCUTS: ShortcutDef[] = [
  { id: "open", group: "file", keys: "Ctrl+O", label: "open" },
  { id: "quickOpen", group: "file", keys: "Ctrl+P", label: "quickOpen" },
  { id: "closeTab", group: "file", keys: "Ctrl+W", label: "closeTab" },
  { id: "reopenTab", group: "file", keys: "Ctrl+Shift+T", label: "closeTab" },
  { id: "refresh", group: "file", keys: "F5", label: "refresh" },
  { id: "back", group: "nav", keys: "Alt+←", label: "back" },
  { id: "forward", group: "nav", keys: "Alt+→", label: "forward" },
  { id: "gotoHeading", group: "nav", keys: "Ctrl+Shift+O", label: "gotoHeading" },
  { id: "nextTab", group: "nav", keys: "Ctrl+Tab", label: "files" },
  { id: "prevTab", group: "nav", keys: "Ctrl+Shift+Tab", label: "files" },
  { id: "toggleView", group: "view", keys: "Ctrl+\\", label: "source" },
  { id: "fontLarger", group: "view", keys: "Ctrl+=", label: "fontLarger" },
  { id: "fontSmaller", group: "view", keys: "Ctrl+-", label: "fontSmaller" },
  { id: "fontReset", group: "view", keys: "Ctrl+0", label: "fontSize" },
  { id: "shortcuts", group: "view", keys: "F1", label: "shortcuts" },
  { id: "find", group: "find", keys: "Ctrl+F", label: "find" },
  { id: "findNext", group: "find", keys: "F3", label: "findNext" },
  { id: "findPrev", group: "find", keys: "Shift+F3", label: "findPrev" },
];

const GROUP_LABEL: Record<ShortcutGroup, MessageKey> = {
  file: "shortcutGroupFile",
  nav: "shortcutGroupNav",
  view: "shortcutGroupView",
  find: "shortcutGroupFind",
};

export function shortcutHint(language: ResolvedLanguage, id: string, label?: MessageKey) {
  const item = SHORTCUTS.find((entry) => entry.id === id);
  const name = t(language, label ?? item?.label ?? "shortcuts");
  return item ? `${name} (${item.keys})` : name;
}

export function shortcutGroups(language: ResolvedLanguage) {
  const groups: ShortcutGroup[] = ["file", "nav", "view", "find"];
  return groups.map((group) => ({
    id: group,
    title: t(language, GROUP_LABEL[group]),
    items: SHORTCUTS.filter((item) => item.group === group).map((item) => ({
      ...item,
      name:
        item.id === "reopenTab"
          ? language === "zh"
            ? "重新打开关闭的标签"
            : "Reopen closed tab"
          : item.id === "nextTab"
            ? language === "zh"
              ? "下一个标签"
              : "Next tab"
            : item.id === "prevTab"
              ? language === "zh"
                ? "上一个标签"
                : "Previous tab"
              : item.id === "toggleView"
                ? language === "zh"
                  ? "切换预览和源码"
                  : "Toggle preview and source"
                : item.id === "fontReset"
                  ? language === "zh"
                    ? "恢复默认字号"
                    : "Reset font size"
                  : t(language, item.label),
    })),
  }));
}

export function isTypingTarget(target: EventTarget | null) {
  if (!(target instanceof HTMLElement)) {
    return false;
  }
  const tag = target.tagName;
  return tag === "INPUT" || tag === "TEXTAREA" || target.isContentEditable;
}
