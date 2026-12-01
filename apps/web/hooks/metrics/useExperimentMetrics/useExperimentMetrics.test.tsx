import { server } from "@/test/msw/server";
import { act, renderHook, waitFor } from "@/test/test-utils";
import { focusManager, QueryClient } from "@tanstack/react-query";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { FRESH_FOR_MS } from "~/providers/QueryProvider";

import { contract } from "@repo/api/contract";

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

/** The experiment's live count, which began reading the store at `computedAt`. */
function counted(measurements30d: number, computedAt: string | null) {
  return {
    ...scoped,
    scoped: { ...scoped.scoped, measurements30d },
    computedAt,
    live: true,
  };
}

const hourly = { ...scoped, live: false };

describe("useExperimentMetrics", () => {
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

  describe("over five minutes, with the app's query client", () => {
    const FIVE_MINUTES = 5 * 60_000;

    beforeEach(() => {
      vi.useFakeTimers({ shouldAdvanceTime: true });
    });

    afterEach(() => {
      focusManager.setFocused(undefined);
      vi.useRealTimers();
    });

    function openOverview() {
      const queryClient = new QueryClient({
        defaultOptions: { queries: { staleTime: FRESH_FOR_MS } },
      });
      return renderHook(() => useExperimentMetrics("exp-1"), { queryClient });
    }

    async function wait(ms: number) {
      await act(() => vi.advanceTimersByTimeAsync(ms));
    }

    it("asks once a minute while the experiment is counted live, never listing the tables or opening their stream", async () => {
      const metrics = server.mount(contract.metrics.getScopedMetrics, {
        body: counted(4_520, "2026-08-30T12:49:00.000Z"),
      });
      const listing = server.mount(contract.experiments.getExperimentTables, { body: [] });
      const stream = server.mount(contract.experiments.watchExperimentTables, { status: 429 });

      const { result } = openOverview();
      await waitFor(() => expect(result.current.data?.scoped?.measurements30d).toBe(4_520));
      // Each minute counts from the last answer, so the fifth lands just after five minutes.
      await wait(FIVE_MINUTES + 30_000);

      expect(metrics.callCount).toBe(1 + 5);
      expect(listing.callCount).toBe(0);
      expect(stream.callCount).toBe(0);
    });

    it("keeps asking past ten minutes in a visible tab nobody touches", async () => {
      const metrics = server.mount(contract.metrics.getScopedMetrics, {
        body: counted(4_520, "2026-08-30T12:49:00.000Z"),
      });
      const { result } = openOverview();
      await waitFor(() => expect(result.current.isSuccess).toBe(true));

      await wait(11 * 60_000 + 30_000);

      expect(metrics.callCount).toBe(1 + 11);
    });

    it("asks nothing while the tab is hidden, and once on its return", async () => {
      const metrics = server.mount(contract.metrics.getScopedMetrics, {
        body: counted(4_520, "2026-08-30T12:49:00.000Z"),
      });
      const { result } = openOverview();
      await waitFor(() => expect(result.current.isSuccess).toBe(true));

      act(() => focusManager.setFocused(false));
      await wait(FIVE_MINUTES);
      expect(metrics.callCount).toBe(1);

      act(() => focusManager.setFocused(true));
      await waitFor(() => expect(metrics.callCount).toBe(2));
    });

    it("asks for hourly figures once every five minutes, whichever source answered them", async () => {
      const metrics = server.mount(contract.metrics.getScopedMetrics, { body: hourly });

      const { result } = openOverview();
      await waitFor(() => expect(result.current.isSuccess).toBe(true));
      await wait(2 * FIVE_MINUTES + 30_000);

      expect(metrics.callCount).toBe(1 + 2);
    });

    it("slows to every five minutes once a reply says the figures are the hourly ones", async () => {
      let asked = 0;
      const metrics = server.mount(contract.metrics.getScopedMetrics, {
        body: () => (asked++ === 0 ? counted(4_520, "2026-08-30T12:49:00.000Z") : hourly),
      });

      const { result } = openOverview();
      await waitFor(() => expect(result.current.data?.live).toBe(true));
      await wait(FIVE_MINUTES);

      expect(metrics.callCount).toBe(2);
      expect(result.current.data?.live).toBe(false);
    });

    it("asks again five minutes after an off it was wrongly told, and shows the live count it then gets", async () => {
      const wronglyOff = { ...hourly, scoped: { ...scoped.scoped, measurements30d: 8 } };
      const replies = [
        counted(11, "2026-08-30T12:00:02.000000Z"),
        wronglyOff,
        counted(12, "2026-08-30T12:06:05.000000Z"),
      ];
      const metrics = server.mount(contract.metrics.getScopedMetrics, {
        body: () => replies.shift(),
      });
      const { result } = openOverview();
      const shown = () => result.current.data?.scoped?.measurements30d;
      await waitFor(() => expect(shown()).toBe(11));

      await wait(60_000);
      await waitFor(() => expect(result.current.isFetching).toBe(false));
      const afterTheOff = shown();
      await wait(FIVE_MINUTES + 30_000);
      await waitFor(() => expect(result.current.isFetching).toBe(false));

      expect([afterTheOff, shown()]).toEqual([8, 12]);
      expect(metrics.callCount).toBe(3);
    });

    it("asks once a minute while the endpoint fails, retrying nothing, and keeps the figures shown", async () => {
      server.mount(contract.metrics.getScopedMetrics, {
        body: counted(4_520, "2026-08-30T12:49:00.000Z"),
      });
      const { result } = openOverview();
      await waitFor(() => expect(result.current.isSuccess).toBe(true));

      const failing = server.mount(contract.metrics.getScopedMetrics, { status: 503 });
      await wait(FIVE_MINUTES + 30_000);

      expect(failing.callCount).toBe(5);
      expect(result.current.data?.scoped?.measurements30d).toBe(4_520);
    });

    it("asks once a minute after a first request that failed, and shows the figures once one answers", async () => {
      const failing = server.mount(contract.metrics.getScopedMetrics, { status: 503 });
      const { result } = openOverview();
      await waitFor(() => expect(result.current.isError).toBe(true));
      await wait(FIVE_MINUTES + 30_000);
      expect(failing.callCount).toBe(1 + 5);

      server.mount(contract.metrics.getScopedMetrics, {
        body: counted(4_520, "2026-08-30T12:49:00.000Z"),
      });
      await wait(60_000);

      await waitFor(() => expect(result.current.data?.scoped?.measurements30d).toBe(4_520));
    });

    it("keeps the count that read the store later when another task's earlier one answers after it, and shows a later lower one", async () => {
      const replies = [
        // Task A read at 12:00:01, task B at 12:00:02 after a measurement arrived.
        counted(10, "2026-08-30T12:00:01.000000Z"),
        counted(11, "2026-08-30T12:00:02.000000Z"),
        counted(10, "2026-08-30T12:00:01.000000Z"),
        { ...counted(0, null), scoped: null },
        // Read after a delete.
        counted(9, "2026-08-30T12:03:00.000000Z"),
      ];
      server.mount(contract.metrics.getScopedMetrics, { body: () => replies.shift() });
      const { result } = openOverview();
      const shown = () => result.current.data?.scoped?.measurements30d;
      await waitFor(() => expect(shown()).toBe(10));

      const afterEachPoll: (number | undefined)[] = [];
      for (let poll = 0; poll < 4; poll++) {
        await wait(60_000);
        await waitFor(() => expect(result.current.isFetching).toBe(false));
        afterEachPoll.push(shown());
      }

      expect(afterEachPoll).toEqual([11, 11, 11, 9]);
    });

    it("keeps a count the store read microseconds later, though both fall in one millisecond", async () => {
      const replies = [
        counted(11, "2026-08-30T12:00:01.000400Z"),
        counted(10, "2026-08-30T12:00:01.000300Z"),
      ];
      server.mount(contract.metrics.getScopedMetrics, { body: () => replies.shift() });
      const { result } = openOverview();
      await waitFor(() => expect(result.current.data?.scoped?.measurements30d).toBe(11));

      await wait(60_000);
      await waitFor(() => expect(result.current.isFetching).toBe(false));

      expect(result.current.data?.scoped?.measurements30d).toBe(11);
    });

    it("keeps a live count and asks on while the flags cannot be evaluated, then shows the next count", async () => {
      // Hourly figures whose reply cannot say whether the experiment is counted live.
      const fallback = { ...scoped, scoped: { ...scoped.scoped, measurements30d: 8 } };
      const replies = [
        counted(11, "2026-08-30T12:00:02.000000Z"),
        fallback,
        counted(12, "2026-08-30T12:02:05.000000Z"),
      ];
      const metrics = server.mount(contract.metrics.getScopedMetrics, {
        body: () => replies.shift(),
      });
      const { result } = openOverview();
      const shown = () => result.current.data?.scoped?.measurements30d;
      await waitFor(() => expect(shown()).toBe(11));

      const afterEachPoll: (number | undefined)[] = [];
      for (let poll = 0; poll < 2; poll++) {
        await wait(60_000);
        await waitFor(() => expect(result.current.isFetching).toBe(false));
        afterEachPoll.push(shown());
      }

      expect(afterEachPoll).toEqual([11, 12]);
      expect(metrics.callCount).toBe(3);
    });

    it("keeps a live count and asks on when an older backend answers without saying whether its figures are live", async () => {
      const replies = [
        counted(11, "2026-08-30T12:00:02.000000Z"),
        scoped,
        counted(12, "2026-08-30T12:02:05.000000Z"),
      ];
      const metrics = server.mount(contract.metrics.getScopedMetrics, {
        body: () => replies.shift(),
      });
      const { result } = openOverview();
      const shown = () => result.current.data?.scoped?.measurements30d;
      await waitFor(() => expect(shown()).toBe(11));

      const afterEachPoll: (number | undefined)[] = [];
      for (let poll = 0; poll < 2; poll++) {
        await wait(60_000);
        await waitFor(() => expect(result.current.isFetching).toBe(false));
        afterEachPoll.push(shown());
      }

      expect(afterEachPoll).toEqual([11, 12]);
      expect(metrics.callCount).toBe(3);
    });
  });
});
