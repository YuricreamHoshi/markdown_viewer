import { invoke } from "@tauri-apps/api/core";
import type {
  MarkdownFile,
  PlantumlDeps,
  ResolvedLink,
  Settings,
  SiblingFile,
} from "./types";

export function readMarkdown(path: string) {
  return invoke<MarkdownFile>("read_markdown", { path });
}

export function resolveLink(baseFile: string, href: string) {
  return invoke<ResolvedLink>("resolve_link", { baseFile, href });
}

export function readImageDataUrl(baseFile: string, href: string) {
  return invoke<string>("read_image_data_url", { baseFile, href });
}

export function openExternal(target: string) {
  return invoke<void>("open_external", { target });
}

export function renderPlantuml(source: string) {
  return invoke<string>("render_plantuml", { source });
}

export function checkPlantumlDeps() {
  return invoke<PlantumlDeps>("check_plantuml_deps");
}

export function watchMarkdown(path: string, related: string[] = []) {
  return invoke<void>("watch_markdown", { path, related });
}

export async function unwatchMarkdown() {
  try {
    await invoke<void>("unwatch_markdown");
  } catch {
    // Ignore missing native bridge during browser preview or shutdown.
  }
}

export function listMarkdownSiblings(path: string) {
  return invoke<SiblingFile[]>("list_markdown_siblings", { path });
}

export function loadSettings() {
  return invoke<Settings>("load_settings");
}

export function saveSettings(settings: Settings) {
  return invoke<void>("save_settings", { settings });
}

export function getStartupFile() {
  return invoke<string | null>("get_startup_file");
}

export function pathsExist(paths: string[]) {
  return invoke<boolean[]>("paths_exist", { paths });
}
