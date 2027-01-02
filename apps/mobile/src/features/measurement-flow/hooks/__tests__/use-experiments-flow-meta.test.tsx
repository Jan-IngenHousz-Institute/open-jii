import { QueryCache, QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { renderHook, waitFor } from "@testing-library/react";
import type { PropsWithChildren } from "react";
import React from "react";
import { beforeEach, describe, expect, it, vi } from "vitest";

import { useExperimentsFlowMeta } from "../use-experiments-flow-meta";

const { getFlow, getVersion } = vi.hoisted(() => ({ getFlow: vi.fn(), getVersion: vi.fn() }));

vi.mock("~/shared/api/orpc", () => ({
  orpc: {
    experiments: {
      getFlow: {
        queryOptions: ({ input, ...options }: { input: { id: string } }) => ({
          queryKey: ["experiment-flow", input.id],
          queryFn: () => getFlow(input),
          ...options,
        }),
      },
    },
    workbooks: {
      getWorkbookVersion: {
        queryOptions: ({ input, ...options }: { input: { id: string; versionId: string } }) => ({
          queryKey: ["workbook-version", input.id, input.versionId],
          queryFn: () => getVersion(input),
          ...options,
        }),
      },
    },
  },
}));

const ref = { id: "exp", workbookId: "wb", workbookVersionId: "v1" };
function version(delay: number) {
  return {
    cells: [{ id: "scan", type: "protocol", payload: { protocolId: "probe", version: 1 } }],
    entitySnapshots: {
      protocols: { probe: { family: "multispeq", code: [{ protocols_pre_delay: delay }] } },
      macros: {},
    },
  };
}

describe("useExperimentsFlowMeta", () => {
  const surfacedErrors: Error[] = [];
  let client: QueryClient;
  const wrapper = ({ children }: PropsWithChildren) => (
    <QueryClientProvider client={client}>{children}</QueryClientProvider>
  );

  beforeEach(() => {
    surfacedErrors.length = 0;
    getFlow.mockReset().mockRejectedValue(new Error("Flow not found"));
    getVersion.mockReset().mockRejectedValue(new Error("Version not found"));
    client = new QueryClient({
      queryCache: new QueryCache({
        onError: (error, query) => {
          if (!query.meta?.suppressToast) surfacedErrors.push(error);
        },
      }),
      defaultOptions: { queries: { retry: false } },
    });
  });
  it("uses the pinned offline snapshots, including a changed pin with the same protocol id", () => {
    client.setQueryData(["workbook-version", "wb", "v1"], version(149990));
    client.setQueryData(["workbook-version", "wb", "v2"], version(60000));
    const { result, rerender } = renderHook(
      (pin: string) => useExperimentsFlowMeta([{ ...ref, workbookVersionId: pin }]),
      { wrapper, initialProps: "v1" },
    );
    expect(result.current.meta.exp).toEqual({
      requiresDevice: true,
      questionsOnly: false,
      stepCount: 1,
      durationMin: 3,
    });
    rerender("v2");
    expect(result.current.meta.exp.durationMin).toBe(1);
    expect(getFlow).not.toHaveBeenCalled();
    expect(getVersion).not.toHaveBeenCalled();
  });

  it("shares version requests and estimates unavailable snapshots with the existing heuristic", async () => {
    getVersion.mockResolvedValue({ ...version(149990), entitySnapshots: undefined });
    const { result } = renderHook(() => useExperimentsFlowMeta([ref, { ...ref, id: "other" }]), {
      wrapper,
    });
    await waitFor(() => expect(result.current.meta.exp?.durationMin).toBe(2));
    expect(result.current.meta.other.durationMin).toBe(2);
    expect(getVersion).toHaveBeenCalledExactlyOnceWith({ id: "wb", versionId: "v1" });
    expect(getFlow).not.toHaveBeenCalled();
  });

  it("falls back to the bare graph without borrowing another version's protocol", async () => {
    client.setQueryData(["workbook-version", "wb", "v2"], version(149990));
    getFlow.mockResolvedValue({
      graph: {
        nodes: [{ id: "scan", type: "measurement", content: { protocolId: "probe" } }],
        edges: [],
      },
    });
    const { result } = renderHook(() => useExperimentsFlowMeta([ref]), { wrapper });
    await waitFor(() => expect(result.current.meta.exp?.durationMin).toBe(2));
    expect(getFlow).toHaveBeenCalledWith({ id: "exp" });
    expect(surfacedErrors).toEqual([]);
  });

  it.each([
    ["leaves out branches", "measurement", 2],
    ["adds the review of a flow with questions only", "question", 3],
  ])("counts the steps that the flow shows: %s", async (_, type, steps) => {
    const ids = ["plot", "route", "last"];
    getFlow.mockResolvedValue({
      graph: {
        nodes: ["question", "branch", type].map((t, i) => ({ id: ids[i], type: t, content: {} })),
        edges: [
          { id: "a", source: "plot", target: "route" },
          { id: "b", source: "route", target: "last" },
        ],
      },
    });
    const { result } = renderHook(() => useExperimentsFlowMeta([ref]), { wrapper });
    await waitFor(() => expect(result.current.meta.exp?.stepCount).toBe(steps));
  });

  it("does not surface errors from optional picker-card metadata requests", async () => {
    renderHook(
      () =>
        useExperimentsFlowMeta([ref, { id: "other", workbookId: null, workbookVersionId: null }]),
      { wrapper },
    );
    await waitFor(() => {
      expect(
        client
          .getQueryCache()
          .findAll()
          .map((query) => query.state.status),
      ).toEqual(["error", "error", "error"]);
    });
    expect(surfacedErrors).toEqual([]);
  });

  it("calls only the pinned version ready, not an earlier one on the phone", async () => {
    client.setQueryData(["workbook-version", "wb", "v1"], version(60000));
    const { result, rerender } = renderHook(
      (pin: string) => useExperimentsFlowMeta([{ ...ref, workbookVersionId: pin }]),
      { wrapper, initialProps: "v1" },
    );
    expect(result.current.offline).toEqual({ exp: "ready" });

    rerender("v2");

    expect(result.current.offline).toEqual({ exp: "unknown" });
    await waitFor(() => expect(result.current.offline).toEqual({ exp: "missing" }));
  });

  it("says nothing about an experiment without a workbook", () => {
    const { result } = renderHook(
      () => useExperimentsFlowMeta([{ id: "exp", workbookId: null, workbookVersionId: null }]),
      { wrapper },
    );
    expect(result.current.offline).toEqual({});
  });
});
