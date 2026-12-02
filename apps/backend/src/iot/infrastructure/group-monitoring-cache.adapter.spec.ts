import { AppError, failure, success } from "../../common/utils/fp-utils";
import type { Result } from "../../common/utils/fp-utils";
import type { ThingConnectivity } from "../core/ports/aws.port";
import type { GroupMonitoringFacts } from "../core/ports/group-monitoring-cache.port";
import { DEVICE_SNAPSHOT_CACHE_MAX_ENTRIES } from "./device-snapshot-cache";
import { GroupMonitoringCacheAdapter } from "./group-monitoring-cache.adapter";

const facts: GroupMonitoringFacts = {
  activity: new Map(),
  throughput: [],
  dataByExperiment: [],
  firmware: [],
  events: [],
};

describe("GroupMonitoringCacheAdapter", () => {
  let cache: GroupMonitoringCacheAdapter;
  const load = vi.fn<() => Promise<Result<GroupMonitoringFacts>>>();

  beforeEach(() => {
    cache = new GroupMonitoringCacheAdapter();
    load.mockReset().mockResolvedValue(success(facts));
  });

  it("evicts least recently used snapshots once the cache reaches its bound", async () => {
    for (let index = 0; index < DEVICE_SNAPSHOT_CACHE_MAX_ENTRIES; index += 1) {
      await cache.getOrLoadFacts(`window-${index}`, load);
    }
    await cache.getOrLoadFacts("window-0", load);
    await cache.getOrLoadFacts("new-window", load);
    await cache.getOrLoadFacts("window-0", load);
    await cache.getOrLoadFacts("new-window", load);
    expect(load).toHaveBeenCalledTimes(DEVICE_SNAPSHOT_CACHE_MAX_ENTRIES + 1);

    await cache.getOrLoadFacts("window-1", load);
    expect(load).toHaveBeenCalledTimes(DEVICE_SNAPSHOT_CACHE_MAX_ENTRIES + 2);
  });

  it("expires a snapshot 30 seconds after loading even if it was recently read", async () => {
    vi.useFakeTimers();
    try {
      await cache.getOrLoadFacts("window", load);
      vi.advanceTimersByTime(29_999);
      await cache.getOrLoadFacts("window", load);
      expect(load).toHaveBeenCalledTimes(1);

      vi.advanceTimersByTime(1);
      await cache.getOrLoadFacts("window", load);
      expect(load).toHaveBeenCalledTimes(2);
    } finally {
      vi.useRealTimers();
    }
  });

  it("shares a load with concurrent callers and retries an incomplete result on the next call", async () => {
    const incomplete = success({ ...facts, firmware: null });
    load.mockResolvedValueOnce(incomplete);

    const first = cache.getOrLoadFacts("window", load);
    const second = cache.getOrLoadFacts("window", load);

    expect(await Promise.all([first, second])).toEqual([incomplete, incomplete]);
    expect(load).toHaveBeenCalledTimes(1);
    expect(await cache.getOrLoadFacts("window", load)).toEqual(success(facts));
    expect(await cache.getOrLoadFacts("window", load)).toEqual(success(facts));
    expect(load).toHaveBeenCalledTimes(2);
  });

  it("retries a failed load of the facts or of the fleet index on the next call", async () => {
    const connectivity = new Map<string, ThingConnectivity>();
    const loadConnectivity = vi
      .fn<() => Promise<Map<string, ThingConnectivity> | null>>()
      .mockResolvedValueOnce(null)
      .mockResolvedValue(connectivity);
    load.mockResolvedValueOnce(failure(AppError.internal("store down")));

    await cache.getOrLoadFacts("window", load);
    await cache.getOrLoadConnectivity("window", loadConnectivity);
    await cache.getOrLoadFacts("window", load);
    await cache.getOrLoadConnectivity("window", loadConnectivity);

    expect(await cache.getOrLoadFacts("window", load)).toEqual(success(facts));
    expect(await cache.getOrLoadConnectivity("window", loadConnectivity)).toBe(connectivity);
    expect(load).toHaveBeenCalledTimes(2);
    expect(loadConnectivity).toHaveBeenCalledTimes(2);
  });
});
