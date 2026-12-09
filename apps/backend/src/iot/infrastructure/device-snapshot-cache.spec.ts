import { DEVICE_SNAPSHOT_CACHE_MAX_ENTRIES, DeviceSnapshotCache } from "./device-snapshot-cache";

describe("DeviceSnapshotCache", () => {
  it("evicts no other key when two finished loads for one key land in a full cache", async () => {
    const cache = new DeviceSnapshotCache<number>(() => true);
    const warm = Array.from(
      { length: DEVICE_SNAPSHOT_CACHE_MAX_ENTRIES - 1 },
      (_, index) => `warm-${String(index)}`,
    );
    for (const key of warm) {
      await cache.getOrLoad(key, () => Promise.resolve(0), true);
    }

    await Promise.all([
      cache.getOrLoad("store", () => Promise.resolve(1), false),
      cache.getOrLoad("store", () => Promise.resolve(2), false),
    ]);
    const reload = vi.fn(() => Promise.resolve(-1));
    for (const key of warm) {
      await cache.getOrLoad(key, reload, true);
    }

    expect(reload).not.toHaveBeenCalled();
  });
});
