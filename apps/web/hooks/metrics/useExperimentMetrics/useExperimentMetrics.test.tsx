import { createExperimentTable } from "@/test/factories";
import type { SpyCall } from "@/test/msw/mount";
import { server } from "@/test/msw/server";
import { act, renderHook, waitFor } from "@/test/test-utils";
import { beforeEach, describe, expect, it } from "vitest";

import { contract } from "@repo/api/contract";
import type { ExperimentTablesEvent } from "@repo/api/domains/experiment/data/experiment-data.schema";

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

function mountListing(source: "store" | "warehouse") {
  return server.mount(contract.experiments.getExperimentTables, {
    body: [RAW],
    headers: { "x-data-source": source },
  });
}

/** The store's change stream, held open until a test sends on it. */
function mountChangeStream() {
  const encoder = new TextEncoder();
  let stream: ReadableStreamDefaultController<Uint8Array> | undefined;
  const spy = server.mount(contract.experiments.watchExperimentTables, {
    body: ({ signal }: SpyCall) => {
      // A browser fails the body's reads once the client hangs up, which the mock does not.
      signal.addEventListener("abort", () => stream?.error(signal.reason));
      return new ReadableStream<Uint8Array>({
        start: (controller) => {
          stream = controller;
        },
      });
    },
  });

  return {
    spy,
    send: (event: ExperimentTablesEvent) =>
      act(async () => {
        stream?.enqueue(encoder.encode(`event: message\ndata: ${JSON.stringify(event)}\n\n`));
        await new Promise((resolve) => setTimeout(resolve, 10));
      }),
  };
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

  it("fetches the figures again when the store's stream says the measurements moved", async () => {
    const listing = mountListing("store");
    const metrics = server.mount(contract.metrics.getScopedMetrics, { body: scoped });
    const stream = mountChangeStream();
    renderHook(() => useExperimentMetrics("exp-1"));
    await waitFor(() => expect(stream.spy.callCount).toBe(1));

    // The stream opens with the tables as they stand, which moves nothing once the listing it
    // reads for their names is in.
    await stream.send({ type: "changed", tables: [RAW_VERSION] });
    await waitFor(() => expect(listing.callCount).toBe(2));
    await stream.send({ type: "heartbeat" });
    expect(metrics.callCount).toBe(1);

    await stream.send({
      type: "changed",
      tables: [{ ...RAW_VERSION, totalRows: 11, contentRevision: "arrived-2" }],
    });

    await waitFor(() => expect(metrics.callCount).toBe(2));
  });

  it("leaves the figures as loaded where the warehouse answers the tables, with no stream", async () => {
    const metrics = server.mount(contract.metrics.getScopedMetrics, { body: scoped });
    const stream = mountChangeStream();

    const { result } = renderHook(() => useExperimentMetrics("exp-1"));

    await waitFor(() => expect(result.current.data?.scoped?.measurements30d).toBe(4_519));
    expect(stream.spy.callCount).toBe(0);
    expect(metrics.callCount).toBe(1);
  });
});
