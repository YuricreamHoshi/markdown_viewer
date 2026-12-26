export function fileName(path: string) {
  return path.split(/[/\\]/).pop() || path;
}

export function dirName(path: string) {
  const parts = path.split(/[/\\]/);
  parts.pop();
  return parts.join("\\") || path;
}

export function isMarkdownName(path: string) {
  return /\.(md|markdown)$/i.test(path);
}

function normalizedPath(path: string) {
  const value = path.replace(/\\/g, "/").replace(/^\/\/\?\/UNC\//i, "//").replace(/^\/\/\?\//, "");
  const windows = /^[A-Za-z]:\//.test(value) || value.startsWith("//") || path.includes("\\");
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
