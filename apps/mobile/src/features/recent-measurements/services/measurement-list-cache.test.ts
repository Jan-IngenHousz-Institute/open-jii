import type { InfiniteData } from "@tanstack/react-query";
import { QueryClient } from "@tanstack/react-query";
import { beforeEach, describe, expect, it } from "vitest";
import {
  applySettledPatchBatch,
  queryKeys,
} from "~/features/recent-measurements/services/measurement-list-cache";
import type {
  MeasurementFilter,
  MeasurementItem,
  MeasurementPage,
} from "~/features/recent-measurements/services/measurement-list-cache";
import type { SettledItem } from "~/features/recent-measurements/services/outbox";
import type { MeasurementCounts } from "~/shared/db/measurements-storage";

// Pure-patcher unit tests. No hooks, no Outbox, no DB — just a fresh
// QueryClient pre-seeded with cache entries and a synthetic batch of
// {id, status} items.

type Status = "pending" | "failed" | "successful";

function item(id: string, status: Status): MeasurementItem {
  return {
    id,
    key: id,
    status,
    experimentName: "E",
    protocolName: "P",
    timestamp: "2026-01-01T10:00:00Z",
    questions: [],
    hasComment: false,
    dayKey: "2026-01-01",
    workbookRunId: "",
    failureReason: null,
  };
}

function seedList(qc: QueryClient, filter: MeasurementFilter, rows: MeasurementItem[]) {
  qc.setQueryData<InfiniteData<MeasurementPage>>(queryKeys.list(filter), {
    pages: [{ rows, next: undefined }],
    pageParams: [0],
  });
}

let qc: QueryClient;

beforeEach(() => {
  qc = new QueryClient();
});

describe("applySettledPatchBatch — list pages", () => {
  it("flips a row's status in the 'all' filter list cache", () => {
    seedList(qc, "all", [item("r1", "pending")]);

    applySettledPatchBatch(qc, [{ id: "r1", status: "successful" }]);

    const data = qc.getQueryData<InfiniteData<MeasurementPage>>(queryKeys.list("all"));
    expect(data?.pages[0].rows[0].status).toBe("successful");
  });

  it("drops a row from the 'unsynced' list when it moves to successful", () => {
    seedList(qc, "unsynced", [item("r1", "pending"), item("r2", "failed")]);

    applySettledPatchBatch(qc, [{ id: "r1", status: "successful" }]);

    const data = qc.getQueryData<InfiniteData<MeasurementPage>>(queryKeys.list("unsynced"));
    expect(data?.pages[0].rows.map((r) => r.key)).toEqual(["r2"]);
  });

  it("keeps the row in 'unsynced' when status flips to failed (still in-set)", () => {
    seedList(qc, "unsynced", [item("r1", "pending")]);

    applySettledPatchBatch(qc, [{ id: "r1", status: "failed" }]);

    const data = qc.getQueryData<InfiniteData<MeasurementPage>>(queryKeys.list("unsynced"));
    expect(data?.pages[0].rows[0]).toMatchObject({ key: "r1", status: "failed" });
  });

  it("returns the same object reference when nothing changed (no spurious re-renders)", () => {
    seedList(qc, "all", [item("r1", "successful")]);
    const before = qc.getQueryData<InfiniteData<MeasurementPage>>(queryKeys.list("all"));

    // Item not in cache — no patch.
    applySettledPatchBatch(qc, [{ id: "x", status: "successful" }]);

    const after = qc.getQueryData<InfiniteData<MeasurementPage>>(queryKeys.list("all"));
    expect(after).toBe(before);
  });

  it("patches multiple list filters in one call", () => {
    seedList(qc, "all", [item("r1", "pending")]);
    seedList(qc, "unsynced", [item("r1", "pending")]);

    applySettledPatchBatch(qc, [{ id: "r1", status: "successful" }]);

    const all = qc.getQueryData<InfiniteData<MeasurementPage>>(queryKeys.list("all"));
    const unsynced = qc.getQueryData<InfiniteData<MeasurementPage>>(queryKeys.list("unsynced"));
    expect(all?.pages[0].rows[0].status).toBe("successful");
    expect(unsynced?.pages[0].rows).toHaveLength(0);
  });
});

describe("applySettledPatchBatch — top (home preview)", () => {
  it("flips a row's status in the flat top cache", () => {
    qc.setQueryData<MeasurementItem[]>(queryKeys.top(3), [
      item("r1", "pending"),
      item("r2", "successful"),
    ]);

    applySettledPatchBatch(qc, [{ id: "r1", status: "successful" }]);

    const data = qc.getQueryData<MeasurementItem[]>(queryKeys.top(3));
    expect(data?.map((r) => [r.key, r.status])).toEqual([
      ["r1", "successful"],
      ["r2", "successful"],
    ]);
  });

  it("keeps the row in the top list when status flips to failed (all-statuses list)", () => {
    qc.setQueryData<MeasurementItem[]>(queryKeys.top(3), [item("r1", "pending")]);

    applySettledPatchBatch(qc, [{ id: "r1", status: "failed" }]);

    const data = qc.getQueryData<MeasurementItem[]>(queryKeys.top(3));
    expect(data).toMatchObject([{ key: "r1", status: "failed" }]);
  });

  it("patches top caches of any size in one call", () => {
    qc.setQueryData<MeasurementItem[]>(queryKeys.top(3), [item("r1", "pending")]);
    qc.setQueryData<MeasurementItem[]>(queryKeys.top(5), [item("r1", "pending")]);

    applySettledPatchBatch(qc, [{ id: "r1", status: "successful" }]);

    expect(qc.getQueryData<MeasurementItem[]>(queryKeys.top(3))?.[0].status).toBe("successful");
    expect(qc.getQueryData<MeasurementItem[]>(queryKeys.top(5))?.[0].status).toBe("successful");
  });

  it("returns the same array reference when nothing changed", () => {
    const seed = [item("r1", "successful")];
    qc.setQueryData<MeasurementItem[]>(queryKeys.top(3), seed);

    applySettledPatchBatch(qc, [{ id: "x", status: "successful" }]);

    expect(qc.getQueryData<MeasurementItem[]>(queryKeys.top(3))).toBe(seed);
  });
});

describe("applySettledPatchBatch — counts", () => {
  it("moves a success from pending to successful", () => {
    seedList(qc, "all", [item("r1", "pending")]);
    qc.setQueryData<MeasurementCounts>(queryKeys.counts, { pending: 2, failed: 0, successful: 1 });

    applySettledPatchBatch(qc, [{ id: "r1", status: "successful" }]);

    expect(qc.getQueryData(queryKeys.counts)).toEqual({ pending: 1, failed: 0, successful: 2 });
  });

  it("moves a failure from pending to failed", () => {
    seedList(qc, "all", [item("r1", "pending")]);
    qc.setQueryData<MeasurementCounts>(queryKeys.counts, { pending: 1, failed: 0, successful: 0 });

    applySettledPatchBatch(qc, [{ id: "r1", status: "failed" }]);

    expect(qc.getQueryData(queryKeys.counts)).toEqual({ pending: 0, failed: 1, successful: 0 });
  });

  it("takes a retried reading out of failed, not out of waiting", () => {
    seedList(qc, "all", [item("f", "failed"), item("p", "pending")]);
    qc.setQueryData<MeasurementCounts>(queryKeys.counts, { pending: 1, failed: 1, successful: 0 });

    applySettledPatchBatch(qc, [{ id: "f", status: "successful" }]);

    expect(qc.getQueryData(queryKeys.counts)).toEqual({ pending: 1, failed: 0, successful: 1 });
  });

  it("patches the list of one experiment as well", () => {
    qc.setQueryData<InfiniteData<MeasurementPage>>(queryKeys.experimentList("exp-1"), {
      pages: [{ rows: [item("p", "pending")], next: undefined }],
      pageParams: [0],
    });

    applySettledPatchBatch(qc, [{ id: "p", status: "successful" }]);

    const data = qc.getQueryData<InfiniteData<MeasurementPage>>(queryKeys.experimentList("exp-1"));
    expect(data?.pages[0].rows[0].status).toBe("successful");
  });

  it("applies the net delta for a mixed multi-id batch", () => {
    seedList(qc, "all", [item("a", "pending"), item("b", "pending"), item("c", "pending")]);
    qc.setQueryData<MeasurementCounts>(queryKeys.counts, { pending: 3, failed: 1, successful: 0 });

    const items: SettledItem[] = [
      { id: "a", status: "successful" },
      { id: "b", status: "successful" },
      { id: "c", status: "failed" },
    ];
    applySettledPatchBatch(qc, items);

    // 3 pending → 0; 2 successful added; 1 retry from pending now failed.
    expect(qc.getQueryData(queryKeys.counts)).toEqual({ pending: 0, failed: 2, successful: 2 });
  });
});

describe("applySettledPatchBatch — edge cases", () => {
  it("leaves an earlier answer in error after a refresh failed, until a read succeeds", async () => {
    const page: MeasurementPage = { rows: [item("r1", "pending")], next: undefined };
    const answers: [readonly unknown[], unknown][] = [
      [queryKeys.list("unsynced"), { pages: [page], pageParams: [undefined] }],
      [queryKeys.day("a", "b"), [item("r1", "pending")]],
      [queryKeys.counts, { pending: 1, failed: 0, successful: 0 }],
    ];
    for (const [queryKey, answer] of answers) {
      qc.setQueryData(queryKey, answer);
      const queryFn = () => Promise.reject(new Error("disk"));
      await qc.fetchQuery({ queryKey, queryFn, retry: false }).catch(() => undefined);
    }

    applySettledPatchBatch(qc, [
      { id: "unrelated", status: "successful" },
      { id: "r1", status: "successful" },
    ]);

    for (const [queryKey, answer] of answers) {
      expect(qc.getQueryState(queryKey)?.status).toBe("error");
      expect(qc.getQueryData(queryKey)).toEqual(answer);
    }
  });

  it("no-ops on empty items", () => {
    seedList(qc, "all", [item("r1", "pending")]);
    const before = qc.getQueryData<InfiniteData<MeasurementPage>>(queryKeys.list("all"));

    applySettledPatchBatch(qc, []);

    expect(qc.getQueryData(queryKeys.list("all"))).toBe(before);
  });
});
