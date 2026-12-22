import { renderHook } from "@testing-library/react";
import { beforeEach, describe, expect, it, vi } from "vitest";
import type { FlowNode } from "~/shared/measurements/flow-node";

import type { WorkbookCell } from "@repo/api/domains/workbook/workbook-cells.schema";
import { cellsToFlowGraph } from "@repo/api/transforms/cells-to-flow";

import { useLoadExperimentFlow } from "../use-load-experiment-flow";

const { useQueryMock, setFlowGraph, setSnapshots } = vi.hoisted(() => ({
  useQueryMock: vi.fn(),
  setFlowGraph: vi.fn(),
  setSnapshots: vi.fn(),
}));

vi.mock("@tanstack/react-query", async (importOriginal) => {
  const actual = await importOriginal<typeof import("@tanstack/react-query")>();
  return { ...actual, useQuery: (opts: unknown) => useQueryMock(opts) };
});

vi.mock("~/shared/api/orpc", () => ({
  orpc: {
    workbooks: {
      getWorkbookVersion: { queryOptions: (o: object) => o },
    },
  },
}));

vi.mock("~/features/measurement-flow/stores/use-measurement-flow-store", () => ({
  useMeasurementFlowStore: { getState: () => ({ setFlowGraph }) },
}));
vi.mock("~/features/measurement-flow/stores/use-flow-snapshots-store", () => ({
  useFlowSnapshotsStore: { getState: () => ({ setSnapshots }) },
}));

const PINNED = { workbookId: "w1", workbookVersionId: "v1" };

let version: Record<string, unknown>;

beforeEach(() => {
  vi.clearAllMocks();
  version = { data: undefined, isLoading: false, isPaused: false, error: null };
  useQueryMock.mockImplementation(() => version);
});

describe("useLoadExperimentFlow", () => {
  it("touches no store until the flow is loaded, then stores the graph in document order", () => {
    const cells: WorkbookCell[] = [
      {
        id: "p1",
        type: "protocol",
        isCollapsed: false,
        payload: { protocolId: "proto-1", version: 1 },
      },
      {
        id: "q1",
        type: "question",
        isCollapsed: false,
        name: "q1",
        question: { kind: "number", text: "q1", required: false },
        isAnswered: false,
      },
    ];
    const entitySnapshots = { protocols: {}, macros: {} };
    version = { ...version, data: { cells, entitySnapshots } };

    const { result } = renderHook(() => useLoadExperimentFlow(PINNED));

    // The page can be open while another flow is paused.
    expect(setFlowGraph).not.toHaveBeenCalled();
    expect(setSnapshots).not.toHaveBeenCalled();

    result.current.load();
    const [nodesArg, edgesArg, cellsArg, versionIdArg] = setFlowGraph.mock.calls[0] as [
      FlowNode[],
      unknown,
      unknown,
      unknown,
    ];
    // Graph derived from the version's cells, with the protocol node hydrated
    // (assert the outcome directly, not via the helper under test).
    const measurement = nodesArg.find((n) => n.type === "measurement");
    expect(measurement?.content?.protocol).toBeDefined();
    expect(edgesArg).toEqual(cellsToFlowGraph(cells).edges);
    expect(cellsArg).toBe(cells);
    expect(versionIdArg).toBe("v1");
    expect(setSnapshots).toHaveBeenCalledExactlyOnceWith("v1", entitySnapshots);
    expect(result.current.isReady).toBe(true);
  });

  it("asks for nothing and loads nothing when the experiment has no workbook", () => {
    const { result } = renderHook(() =>
      useLoadExperimentFlow({ workbookId: null, workbookVersionId: null }),
    );

    expect(useQueryMock).toHaveBeenCalledWith(expect.objectContaining({ enabled: false }));
    expect(result.current.isReady).toBe(false);
    result.current.load();
    expect(setFlowGraph).not.toHaveBeenCalled();
  });

  it("passes on that the version is missing offline, and that a read failed", () => {
    const err = new Error("refused");
    version = { ...version, isPaused: true, error: err };

    const { result } = renderHook(() => useLoadExperimentFlow(PINNED));

    expect(result.current).toMatchObject({ isPaused: true, error: err, isReady: false });
  });
});
