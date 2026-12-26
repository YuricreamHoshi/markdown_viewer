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

export function samePath(left: string, right: string) {
  return left.replace(/\\/g, "/").toLowerCase() === right.replace(/\\/g, "/").toLowerCase();
}
