import { QueryClient, QueryClientProvider, onlineManager } from "@tanstack/react-query";
import { renderHook, waitFor } from "@testing-library/react";
import React from "react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { queryDefaultOptions } from "~/shared/ui/query-defaults";

import { useSensorCalibrationHistory } from "./use-sensor-calibration-history";

const mocks = vi.hoisted(() => ({
  sensor: vi.fn<(input: unknown) => Promise<unknown>>(),
  active: vi.fn<(input: unknown) => Promise<unknown>>(),
  runs: vi.fn<(input: unknown) => Promise<unknown>>(),
  definitions: vi.fn<(input: unknown) => Promise<unknown>>(),
}));

function query(name: string, call: (input: unknown) => Promise<unknown>) {
  return {
    queryOptions: ({ input, ...options }: { input: unknown } & Record<string, unknown>) => ({
      ...options,
      queryKey: [name, input],
      queryFn: () => call(input),
    }),
  };
}

vi.mock("~/shared/api/orpc", () => ({
  orpc: {
    iot: {
      getIotDevice: query("sensor", (input) => mocks.sensor(input)),
      getActiveDeviceCalibration: query("active", (input) => mocks.active(input)),
      listDeviceCalibrationRuns: query("runs", (input) => mocks.runs(input)),
      listCalibrationDefinitions: query("definitions", (input) => mocks.definitions(input)),
    },
  },
}));

const SENSOR = { id: "sensor-1", name: "Bench MiniPAR" };
const ACTIVE = { deviceId: SENSOR.id, blocks: {} };
const RUNS = [{ id: "run-2", definitionId: "definition-1" }];

function clientOf(overrides: Record<string, unknown> = { retry: false }) {
  return new QueryClient({
    defaultOptions: { queries: { ...queryDefaultOptions.queries, ...overrides } },
  });
}

function renderHistory(client = clientOf()) {
  const wrapper = ({ children }: { children: React.ReactNode }) =>
    React.createElement(QueryClientProvider, { client }, children);
  return renderHook(() => useSensorCalibrationHistory(SENSOR.id), { wrapper });
}

afterEach(() => {
  onlineManager.setOnline(true);
});

beforeEach(() => {
  mocks.sensor.mockReset().mockResolvedValue(SENSOR);
  mocks.active.mockReset().mockResolvedValue(ACTIVE);
  mocks.runs.mockReset().mockResolvedValue(RUNS);
  mocks.definitions
    .mockReset()
    .mockResolvedValue([{ id: "definition-1", name: "MiniPAR PAR calibration" }]);
});

describe("useSensorCalibrationHistory", () => {
  it("reads the sensor, what is in force and the runs of that one device, each run by name", async () => {
    const { result } = renderHistory();

    expect(result.current.isLoading).toBe(true);
    await waitFor(() =>
      expect(result.current.names.get("definition-1")).toBe("MiniPAR PAR calibration"),
    );

    expect(result.current).toMatchObject({
      sensor: SENSOR,
      active: ACTIVE,
      runs: RUNS,
      isLoading: false,
      isError: false,
    });
    for (const read of [mocks.sensor, mocks.active, mocks.runs]) {
      expect(read).toHaveBeenCalledWith({ deviceId: SENSOR.id });
    }
  });

  it("asks again each time the screen opens, showing what it held until the answer", async () => {
    const client = clientOf();
    const first = renderHistory(client);
    await waitFor(() => expect(first.result.current.runs).toEqual(RUNS));
    first.unmount();

    const later = [{ id: "run-3", definitionId: "definition-1" }, ...RUNS];
    mocks.runs.mockResolvedValue(later);
    const { result } = renderHistory(client);

    expect(result.current).toMatchObject({ runs: RUNS, isLoading: false });
    await waitFor(() => expect(result.current.runs).toEqual(later));
  });

  it("is offline, not empty, when nothing was read before the connection went", async () => {
    onlineManager.setOnline(false);
    mocks.active.mockRejectedValue(new Error("down"));
    const { result } = renderHistory(clientOf({ retryDelay: 0 }));

    await waitFor(() => expect(result.current.isOffline).toBe(true));

    expect(result.current).toMatchObject({ isLoading: true, isError: false });
  });

  it("keeps what it held when it is opened again without a connection", async () => {
    const client = clientOf();
    const first = renderHistory(client);
    await waitFor(() => expect(first.result.current.isLoading).toBe(false));
    first.unmount();

    for (const read of [mocks.sensor, mocks.active, mocks.runs]) {
      read.mockRejectedValue(new Error("down"));
    }
    const { result } = renderHistory(client);
    await waitFor(() => expect(client.isFetching()).toBe(0));

    expect(result.current).toMatchObject({
      active: ACTIVE,
      runs: RUNS,
      isLoading: false,
      isError: false,
      isOffline: false,
    });
  });

  it("keeps the history when only the calibrations' names cannot be read", async () => {
    mocks.definitions.mockRejectedValue(new Error("down"));
    const { result } = renderHistory();

    await waitFor(() => expect(mocks.definitions).toHaveBeenCalled());

    expect(result.current).toMatchObject({ runs: RUNS, isError: false });
    expect(result.current.names.size).toBe(0);
  });

  it.each([
    ["sensor", mocks.sensor],
    ["calibration in force", mocks.active],
    ["list of runs", mocks.runs],
  ])("fails when the %s cannot be read", async (_name, read) => {
    read.mockRejectedValue(new Error("down"));
    const { result } = renderHistory();

    await waitFor(() => expect(result.current.isError).toBe(true));
  });
});
