import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { renderHook, waitFor } from "@testing-library/react";
import React from "react";
import { beforeEach, describe, expect, it, vi } from "vitest";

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

function renderHistory() {
  const client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  const wrapper = ({ children }: { children: React.ReactNode }) =>
    React.createElement(QueryClientProvider, { client }, children);
  return renderHook(() => useSensorCalibrationHistory(SENSOR.id), { wrapper });
}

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
