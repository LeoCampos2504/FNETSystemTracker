import { beforeEach, describe, expect, it, vi } from "vitest";
import { cached, cacheSize, clearCache } from "./memory-cache";

beforeEach(() => clearCache());

describe("short in-memory cache", () => {
  it("shares one read between concurrent callers and keeps it until it expires", async () => {
    const load = vi.fn(async () => ({ rows: 1 }));
    const [a, b] = await Promise.all([cached("k", 1000, load, false, 0), cached("k", 1000, load, false, 0)]);
    expect(a).toBe(b);
    await cached("k", 1000, load, false, 999);
    expect(load).toHaveBeenCalledTimes(1);
    await cached("k", 1000, load, false, 1001);
    expect(load).toHaveBeenCalledTimes(2);
  });
  it("reads again when asked fresh, but joins a read still in progress", async () => {
    let release = () => {};
    const slow = vi.fn(() => new Promise<number>((resolve) => { release = () => resolve(1); }));
    const first = cached("k", 1000, slow, false, 0), joined = cached("k", 1000, slow, true, 0);
    release();
    expect(await first).toBe(await joined);
    expect(slow).toHaveBeenCalledTimes(1);
    await cached("k", 1000, async () => 2, true, 10).then((value) => expect(value).toBe(2));
  });
  it("does not keep a failed read", async () => {
    await expect(cached("k", 1000, async () => { throw new Error("db"); }, false, 0)).rejects.toThrow("db");
    expect(await cached("k", 1000, async () => 3, false, 1)).toBe(3);
  });
  it("is bounded and can forget a prefix", async () => {
    for (let i = 0; i < 40; i++) await cached("other:" + i, 1000, async () => i, false, 0);
    expect(cacheSize()).toBe(32);
    await cached("synced:a", 1000, async () => 1, false, 0);
    clearCache("synced:");
    const load = vi.fn(async () => 2);
    expect(await cached("synced:a", 1000, load, false, 1)).toBe(2);
    expect(load).toHaveBeenCalledTimes(1);
  });
});
