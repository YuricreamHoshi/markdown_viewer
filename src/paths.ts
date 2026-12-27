function isWindowsPath(path: string) {
  return /^[A-Za-z]:[\\/]/.test(path)
    || path.startsWith("\\\\")
    || path.startsWith("//?/")
    || (path.includes("\\") && !path.startsWith("/"));
}

export function fileName(path: string) {
  const parts = path.split(isWindowsPath(path) ? /[/\\]/ : /\//);
  return parts.pop() || path;
}

export function dirName(path: string) {
  const windows = isWindowsPath(path);
  const parts = path.split(windows ? /[/\\]/ : /\//);
  parts.pop();
  if (!windows && path.startsWith("/")) {
    return parts.length <= 1 ? "/" : parts.join("/");
  }
  return parts.join(windows ? "\\" : "/") || path;
}

export function isMarkdownName(path: string) {
  return /\.(md|markdown)$/i.test(path);
}

function normalizedPath(path: string) {
  const windows = isWindowsPath(path);
  const value = windows
    ? path.replace(/\\/g, "/").replace(/^\/\/\?\/UNC\//i, "//").replace(/^\/\/\?\//, "")
    : path;
  const root = value.match(/^(?:[A-Za-z]:\/|\/\/[^/]+\/[^/]+\/?|\/)/)?.[0] ?? "";
  const parts: string[] = [];
  for (const part of value.slice(root.length).split("/")) {
    if (!part || part === ".") continue;
    if (part === ".." && parts.length && parts[parts.length - 1] !== "..") parts.pop();
    else if (part !== ".." || !root) parts.push(part);
  }
  const result = root + parts.join("/");
  return windows ? result.toLowerCase() : result;
}

export function samePath(left: string, right: string) {
  return normalizedPath(left) === normalizedPath(right);
}
