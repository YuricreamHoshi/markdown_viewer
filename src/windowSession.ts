import type { WindowState } from "./types";

// Native bounds queries can finish in a different order from move/resize events.
export function createWindowSaver(
  readBounds: () => Promise<WindowState | null>,
  save: (bounds: WindowState | null, exiting: boolean) => Promise<boolean>,
) {
  let revision = 0;
  return async (exiting = false) => {
    const request = ++revision;
    const bounds = await readBounds().catch(() => null);
    if (request !== revision) return false;
    return save(bounds, exiting);
  };
}

export function createWindowCloser(
  closing: { current: boolean },
  flush: () => Promise<boolean>,
  destroy: () => Promise<void>,
  onFailure: (stage: "save" | "destroy", error?: unknown) => void,
) {
  return async (skipSave = false) => {
    if (closing.current) return;
    closing.current = true;
    let stage: "save" | "destroy" = "save";
    try {
      if (!skipSave && !(await flush())) {
        closing.current = false;
        onFailure(stage);
        return;
      }
      stage = "destroy";
      await destroy();
    } catch (error) {
      closing.current = false;
      onFailure(stage, error);
    }
  };
}
