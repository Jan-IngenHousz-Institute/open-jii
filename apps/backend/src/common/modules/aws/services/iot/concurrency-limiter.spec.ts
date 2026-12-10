import { ConcurrencyLimiter } from "./concurrency-limiter";

describe("ConcurrencyLimiter", () => {
  it.each([0, -1, 1.5, NaN, Infinity])("rejects invalid limit %s", (limit) => {
    expect(() => new ConcurrencyLimiter(limit)).toThrow();
  });

  it("limits concurrency and starts waiting tasks in FIFO order after release", async () => {
    const limiter = new ConcurrencyLimiter(2);
    const starts: number[] = [];
    const releases: (() => void)[] = [];
    let active = 0;
    let peak = 0;
    const tasks = Array.from({ length: 5 }, (_, i) =>
      limiter.run(async () => {
        starts.push(i);
        active++;
        peak = Math.max(peak, active);
        await new Promise<void>((resolve) => releases.push(resolve));
        active--;
      }),
    );
    expect(starts).toEqual([0, 1]);
    for (let i = 0; i < 3; i++) {
      releases[i]();
      await tasks[i];
      await Promise.resolve();
      expect(starts).toEqual(Array.from({ length: i + 3 }, (_, n) => n));
    }
    releases[3]();
    releases[4]();
    await Promise.all(tasks);
    expect(peak).toBe(2);
  });

  it("hands a released slot to the next waiter before a new caller", async () => {
    const limiter = new ConcurrencyLimiter(1);
    const starts: string[] = [];
    let releaseA!: () => void;
    let releaseB!: () => void;
    const a = limiter.run(async () => {
      starts.push("A");
      await new Promise<void>((resolve) => (releaseA = resolve));
    });
    const b = limiter.run(async () => {
      starts.push("B");
      await new Promise<void>((resolve) => (releaseB = resolve));
    });
    releaseA();
    const c = limiter.run(() => {
      starts.push("C");
      return Promise.resolve();
    });
    await a;
    await Promise.resolve();
    expect(starts).toEqual(["A", "B"]);
    releaseB();
    await Promise.all([b, c]);
    expect(starts).toEqual(["A", "B", "C"]);
  });

  it.each([false, true])("releases a slot after failure (sync: %s)", async (sync) => {
    const limiter = new ConcurrencyLimiter(1);
    const error = new Error("failure");
    let release!: () => void;
    const first = limiter.run(() => {
      if (sync) throw error;
      return new Promise<void>((_resolve, reject) => {
        release = () => reject(error);
      });
    });
    const rejection = expect(first).rejects.toBe(error);
    const next = limiter.run(() => Promise.resolve("next"));
    if (!sync) release();
    await rejection;
    await expect(next).resolves.toBe("next");
    await expect(limiter.run(() => Promise.resolve("fresh"))).resolves.toBe("fresh");
  });
});
