import { createExperimentTable } from "@/test/factories";
import { mountChangeStream } from "@/test/msw/change-stream";
import { server } from "@/test/msw/server";
import { act, renderHook, waitFor } from "@/test/test-utils";
import { focusManager, QueryClient } from "@tanstack/react-query";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import { contract } from "@repo/api/contract";
import type { ExperimentTableMetadata } from "@repo/api/domains/experiment/data/experiment-data.schema";

import { useExperimentMetrics } from "./useExperimentMetrics";

const scoped = {
  scope: "experiment" as const,
  scoped: {
    measurements30d: 4_519,
    activeExperiments30d: 1,
    contributors30d: 0,
    devices30d: 4,
    activity: [{ date: "2026-08-30", measurements: 4_519 }],
    previousMeasurements: 4_100,
    activeDays: 1,
    peak: { date: "2026-08-30", measurements: 4_519 },
    lastActivityDate: "2026-08-30",
  },
  baseline: { measurements30d: 18_439_869, activeExperiments30d: 11 },
  computedAt: "2026-08-30T12:48:55.000Z",
};

const RAW = createExperimentTable({
  identifier: "raw_data",
  totalRows: 10,
  latestRowAt: "2026-09-22T10:05:00.000Z",
  schemaRevision: "schema-1",
  contentRevision: "arrived-1",
});

const RAW_VERSION = {
  identifier: RAW.identifier,
  displayName: null,
  totalRows: RAW.totalRows,
  latestRowAt: RAW.latestRowAt,
  schemaRevision: RAW.schemaRevision,
  contentRevision: "arrived-1",
};

/** The measurements table after `rows` more arrived. */
function movedBy(rows: number) {
  return { ...RAW_VERSION, totalRows: RAW.totalRows + rows, contentRevision: `arrived-${rows}` };
}

/** Figures the store counted at the moment it answered, one more than the ones it held before. */
function freshFigures() {
  return {
    ...scoped,
    scoped: { ...scoped.scoped, measurements30d: 4_520 },
    computedAt: new Date().toISOString(),
  };
}

/** As the app's provider makes it: figures fresh for 30 s, failed requests retried three times. */
function appQueryClient() {
  return new QueryClient({ defaultOptions: { queries: { staleTime: 30_000 } } });
}

function mountListing(source: "store" | "warehouse", body: ExperimentTableMetadata[] = [RAW]) {
  return server.mount(contract.experiments.getExperimentTables, {
    body,
    headers: { "x-data-source": source },
  });
}

describe("useExperimentMetrics", () => {
  beforeEach(() => {
    mountListing("warehouse");
  });

  it("scopes the request to the experiment it was given", async () => {
    const spy = server.mount(contract.metrics.getScopedMetrics, { body: scoped });

    const { result } = renderHook(() => useExperimentMetrics("exp-1"));

    await waitFor(() => {
      expect(result.current.data?.scoped?.measurements30d).toBe(4_519);
    });

    const call = spy.calls[spy.calls.length - 1];
    expect(call.query.scope).toBe("experiment");
    expect(call.query.experimentId).toBe("exp-1");
  });

  it("surfaces a refusal as an error rather than empty activity", async () => {
    server.mount(contract.metrics.getScopedMetrics, { status: 403 });

    const { result } = renderHook(() => useExperimentMetrics("exp-1"));

    await waitFor(() => {
      expect(result.current.isError).toBe(true);
    });
    expect(result.current.data).toBeUndefined();
  });

  describe("on a timeline", () => {
    beforeEach(() => {
      vi.useFakeTimers({ shouldAdvanceTime: true });
      // The stream's reconnect wait is then exactly its base.
      vi.spyOn(Math, "random").mockReturnValue(0.5);
    });

    afterEach(() => {
      focusManager.setFocused(undefined);
      vi.useRealTimers();
      vi.restoreAllMocks();
    });

    /** Lets time pass on an open stream, which the backend keeps alive with heartbeats. */
    async function beat(stream: ReturnType<typeof mountChangeStream>, times: number) {
      for (let beat = 0; beat < times; beat++) {
        await act(() => vi.advanceTimersByTimeAsync(20_000));
        await act(() => stream.send({ type: "heartbeat" }));
      }
    }

    /** Opens the overview on a store listing and waits for its stream's first change to land. */
    async function openOnStore(
      tables: ExperimentTableMetadata[] = [RAW],
      queryClient: QueryClient | undefined = undefined,
      figures: unknown = freshFigures,
    ) {
      const listing = mountListing("store", tables);
      const metrics = server.mount(contract.metrics.getScopedMetrics, { body: figures });
      const stream = mountChangeStream();
      const hook = renderHook(() => useExperimentMetrics("exp-1"), { queryClient });
      await waitFor(() => expect(stream.opened()).toBe(1));
      const versions = tables.length === 0 ? [] : [RAW_VERSION];
      await act(() => stream.send({ type: "changed", tables: versions }));
      // The stream's first change waits for a listing read that gives its tables' names.
      await waitFor(() => expect(listing.callCount).toBe(2));
      return { listing, metrics, stream, hook };
    }

    it("leaves warehouse figures as loaded, opening no stream and asking nothing more", async () => {
      const metrics = server.mount(contract.metrics.getScopedMetrics, { body: scoped });
      const stream = mountChangeStream();

      const { result } = renderHook(() => useExperimentMetrics("exp-1"));
      await waitFor(() => expect(result.current.data?.scoped?.measurements30d).toBe(4_519));
      await act(() => vi.advanceTimersByTimeAsync(5 * 60_000));

      expect(stream.opened()).toBe(0);
      expect(metrics.callCount).toBe(1);
    });

    it("fetches a burst of new measurements once at the gap's end, and once more a minute later", async () => {
      const { metrics, stream } = await openOnStore();
      expect(metrics.callCount).toBe(1);

      for (let rows = 1; rows <= 5; rows++) {
        await act(() => stream.send({ type: "changed", tables: [movedBy(rows)] }));
        await act(() => vi.advanceTimersByTimeAsync(100));
      }
      expect(metrics.callCount).toBe(1);

      await act(() => vi.advanceTimersByTimeAsync(30_000));
      await waitFor(() => expect(metrics.callCount).toBe(2));

      await act(() => vi.advanceTimersByTimeAsync(28_000));
      expect(metrics.callCount).toBe(2);
      await act(() => vi.advanceTimersByTimeAsync(3_000));
      await waitFor(() => expect(metrics.callCount).toBe(3));

      await beat(stream, 9);
      expect(metrics.callCount).toBe(3);
    });

    it("fetches at most once every 30 s while measurements keep arriving", async () => {
      const { metrics, stream } = await openOnStore();

      for (let check = 1; check <= 40; check++) {
        await act(() => stream.send({ type: "changed", tables: [movedBy(check)] }));
        await act(() => vi.advanceTimersByTimeAsync(3_000));
      }

      // Two minutes of changes every 3 s: the first load, then one fetch per 30 s.
      expect(metrics.callCount).toBeLessThanOrEqual(5);
      expect(metrics.callCount).toBeGreaterThanOrEqual(4);
    });

    it("fetches the figures when an experiment's first measurements arrive", async () => {
      const { metrics, stream } = await openOnStore([]);

      mountListing("store", [RAW]);
      await act(() => stream.send({ type: "changed", tables: [RAW_VERSION] }));
      await act(() => vi.advanceTimersByTimeAsync(30_000));

      await waitFor(() => expect(metrics.callCount).toBe(2));
    });

    it("keeps the gap after a failed request, sending each request once", async () => {
      const { metrics, stream } = await openOnStore([RAW], appQueryClient());
      for (let check = 1; check <= 20; check++) {
        await act(() => stream.send({ type: "changed", tables: [movedBy(check)] }));
        await act(() => vi.advanceTimersByTimeAsync(2_990));
      }
      expect(metrics.callCount).toBeLessThanOrEqual(3);

      const failing = server.mount(contract.metrics.getScopedMetrics, { status: 503 });
      for (let check = 21; check <= 60; check++) {
        await act(() => stream.send({ type: "changed", tables: [movedBy(check)] }));
        await act(() => vi.advanceTimersByTimeAsync(2_990));
      }

      // Two minutes of changes every 3 s while the path fails: one request per 30 s.
      expect(failing.callCount).toBeLessThanOrEqual(4);
    });

    it("keeps the gap when the first load fails, and shows the figures once the store answers", async () => {
      mountListing("store");
      const failing = server.mount(contract.metrics.getScopedMetrics, { status: 503 });
      const stream = mountChangeStream();
      const { result } = renderHook(() => useExperimentMetrics("exp-1"), {
        queryClient: appQueryClient(),
      });
      await waitFor(() => expect(stream.opened()).toBe(1));
      await act(() => stream.send({ type: "changed", tables: [RAW_VERSION] }));
      // The first load goes out before the listing says the store answers, so the client retries it.
      await act(() => vi.advanceTimersByTimeAsync(10_000));
      const firstLoad = failing.callCount;
      expect(firstLoad).toBeLessThanOrEqual(4);

      for (let check = 1; check <= 20; check++) {
        await act(() => stream.send({ type: "changed", tables: [movedBy(check)] }));
        await act(() => vi.advanceTimersByTimeAsync(2_990));
      }
      expect(failing.callCount - firstLoad).toBeLessThanOrEqual(2);

      const answering = server.mount(contract.metrics.getScopedMetrics, { body: freshFigures });
      await act(() => vi.advanceTimersByTimeAsync(31_000));
      await waitFor(() => expect(result.current.data?.scoped?.measurements30d).toBe(4_520));
      await beat(stream, 9);
      expect(answering.callCount).toBeLessThanOrEqual(2);
    });

    it("asks again after a remount within half a minute of figures the store held", async () => {
      const queryClient = appQueryClient();
      const { stream, hook } = await openOnStore([RAW], queryClient, scoped);
      // The store answers the figures it held, which miss the change.
      const holding = server.mount(contract.metrics.getScopedMetrics, { body: scoped });
      await act(() => stream.send({ type: "changed", tables: [movedBy(1)] }));
      await act(() => vi.advanceTimersByTimeAsync(30_000));
      await waitFor(() => expect(holding.callCount).toBe(1));
      server.mount(contract.metrics.getScopedMetrics, { body: freshFigures });
      hook.unmount();
      await act(() => vi.advanceTimersByTimeAsync(10_000));

      const again = renderHook(() => useExperimentMetrics("exp-1"), { queryClient });
      await waitFor(() => expect(stream.opened()).toBe(2));
      await act(() => stream.send({ type: "changed", tables: [movedBy(1)] }));
      await beat(stream, 4);

      await waitFor(() => expect(again.result.current.data?.scoped?.measurements30d).toBe(4_520));
    });

    it("asks again when the request that settles a change fails", async () => {
      const { stream, hook } = await openOnStore([RAW], appQueryClient(), scoped);
      server.mount(contract.metrics.getScopedMetrics, { body: scoped });
      await act(() => stream.send({ type: "changed", tables: [movedBy(1)] }));
      await act(() => vi.advanceTimersByTimeAsync(30_000));
      const failing = server.mount(contract.metrics.getScopedMetrics, { status: 503 });
      await beat(stream, 2);
      await waitFor(() => expect(failing.callCount).toBe(1));

      server.mount(contract.metrics.getScopedMetrics, { body: freshFigures });
      await beat(stream, 3);

      await waitFor(() => expect(hook.result.current.data?.scoped?.measurements30d).toBe(4_520));
    });

    it("asks every minute while the store refuses the stream", async () => {
      mountListing("store");
      const metrics = server.mount(contract.metrics.getScopedMetrics, { body: freshFigures });
      server.mount(contract.experiments.watchExperimentTables, { status: 429 });
      renderHook(() => useExperimentMetrics("exp-1"));
      await waitFor(() => expect(metrics.callCount).toBe(1));

      await act(() => vi.advanceTimersByTimeAsync(60_000));
      await waitFor(() => expect(metrics.callCount).toBe(2));
      await act(() => vi.advanceTimersByTimeAsync(60_000));
      await waitFor(() => expect(metrics.callCount).toBe(3));
    });

    it("closes the stream in a hidden tab and on leaving the page", async () => {
      const { stream, hook } = await openOnStore();

      act(() => focusManager.setFocused(false));
      await waitFor(() => expect(stream.closed()).toBe(1));

      act(() => focusManager.setFocused(true));
      await waitFor(() => expect(stream.opened()).toBe(2));
      hook.unmount();
      await waitFor(() => expect(stream.closed()).toBe(2));
    });

    it("closes the stream after ten idle minutes", async () => {
      const { stream } = await openOnStore();

      await beat(stream, 29);
      await act(() => vi.advanceTimersByTimeAsync(30_000));

      await waitFor(() => expect(stream.closed()).toBe(1));
    });
  });
});
