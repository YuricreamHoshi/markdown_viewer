import { describe, expect, it, vi } from "vitest";
import { createWindowCloser, createWindowSaver } from "./windowSession";

function deferred<T>() {
  let resolve!: (value: T) => void;
  const promise = new Promise<T>((finish) => { resolve = finish; });
  return { promise, resolve };
}

describe("window session", () => {
  it("coalesces repeated closes and waits for startup and the final write before destroy", async () => {
    const startup = deferred<void>();
    const write = deferred<boolean>();
    const capture = vi.fn(() => write.promise);
    const destroy = vi.fn(async () => {});
    const close = createWindowCloser({ current: false }, async () => {
      await startup.promise;
      return capture();
    }, destroy, vi.fn());
    const first = close();
    await close();
    expect(capture).not.toHaveBeenCalled();
    startup.resolve();
    await startup.promise;
    await close();
    expect(capture).toHaveBeenCalledTimes(1);
    expect(destroy).not.toHaveBeenCalled();
    write.resolve(true);
    await first;
    await close();
    expect(destroy).toHaveBeenCalledTimes(1);
  });

  it("allows a new attempt after save and destroy failures", async () => {
    const flush = vi.fn(async () => true).mockResolvedValueOnce(false);
    const failure = vi.fn();
    const error = new Error("IPC unavailable");
    const destroy = vi.fn(async () => {}).mockRejectedValueOnce(error);
    const close = createWindowCloser({ current: false }, flush, destroy, failure);
    await close();
    expect(destroy).not.toHaveBeenCalled();
    expect(failure).toHaveBeenCalledWith("save");
    await close();
    expect(failure).toHaveBeenCalledWith("destroy", error);
    await close();
    expect(flush).toHaveBeenCalledTimes(3);
    expect(destroy).toHaveBeenCalledTimes(2);
  });

  it("allows explicit exit without saving after a rejected IPC call", async () => {
    const flush = vi.fn(async () => { throw new Error("read failed"); });
    const destroy = vi.fn(async () => {});
    const close = createWindowCloser({ current: false }, flush, destroy, vi.fn());
    await close();
    await close(true);
    expect(flush).toHaveBeenCalledTimes(1);
    expect(destroy).toHaveBeenCalledTimes(1);
  });

  it("discards late resize results even if closing has already failed", async () => {
    const old = deferred<{ width: number; height: number }>();
    const read = vi.fn(async () => ({ width: 1280, height: 800 })).mockReturnValueOnce(old.promise);
    const save = vi.fn(async () => false);
    const persist = createWindowSaver(read, save);
    const delayed = persist();
    await persist(true);
    old.resolve({ width: 900, height: 700 });
    await delayed;
    expect(save).toHaveBeenCalledTimes(1);
    expect(save).toHaveBeenCalledWith({ width: 1280, height: 800 }, true);
  });

  it("still flushes the session if window bounds are unavailable", async () => {
    const save = vi.fn(async () => true);
    const persist = createWindowSaver(async () => { throw new Error("minimized"); }, save);
    expect(await persist(true)).toBe(true);
    expect(save).toHaveBeenCalledWith(null, true);
  });
});
