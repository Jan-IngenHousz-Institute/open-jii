import { QueryClient, QueryClientProvider, onlineManager, skipToken } from "@tanstack/react-query";
import { renderHook, waitFor } from "@testing-library/react";
import React from "react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { queryDefaultOptions } from "~/shared/ui/query-defaults";

import { useCalibrationReport } from "./use-calibration-report";

const mocks = vi.hoisted(() => ({
  run: vi.fn<(input: unknown) => Promise<unknown>>(),
  calibrations: vi.fn<(input: unknown) => Promise<unknown>>(),
  definition: vi.fn<(input: unknown) => Promise<unknown>>(),
}));

function query(name: string, call: (input: unknown) => Promise<unknown>) {
  return {
    queryOptions: ({ input, ...options }: { input: unknown } & Record<string, unknown>) => ({
      ...options,
      queryKey: [name, input === skipToken ? "skip" : input],
      queryFn: input === skipToken ? skipToken : () => call(input),
    }),
  };
}

vi.mock("~/shared/api/orpc", () => ({
  orpc: {
    iot: {
      getCalibrationRun: query("run", (input) => mocks.run(input)),
      listDeviceCalibrations: query("calibrations", (input) => mocks.calibrations(input)),
      getCalibrationDefinition: query("definition", (input) => mocks.definition(input)),
    },
  },
}));

const RUN = { id: "run-2", deviceId: "sensor-1", definitionId: "definition-1" };
const EARLIER = { id: "calibration-1", runId: "run-1" };
const OWN = { id: "calibration-2", runId: RUN.id };

function clientOf(overrides: Record<string, unknown> = { retry: false }) {
  return new QueryClient({
    defaultOptions: { queries: { ...queryDefaultOptions.queries, ...overrides } },
  });
}

function renderReport(client = clientOf()) {
  const wrapper = ({ children }: { children: React.ReactNode }) =>
    React.createElement(QueryClientProvider, { client }, children);
  return renderHook(() => useCalibrationReport(RUN.id), { wrapper });
}

afterEach(() => {
  onlineManager.setOnline(true);
});

beforeEach(() => {
  mocks.run.mockReset().mockResolvedValue(RUN);
  mocks.calibrations.mockReset().mockResolvedValue([EARLIER, OWN]);
  mocks.definition.mockReset().mockResolvedValue({ name: "MiniPAR PAR calibration" });
});

describe("useCalibrationReport", () => {
  it("finds the calibration this run put in force among the device's others", async () => {
    const { result } = renderReport();

    await waitFor(() => expect(result.current.definitionName).toBe("MiniPAR PAR calibration"));
    await waitFor(() => expect(result.current.isLoading).toBe(false));

    expect(result.current).toMatchObject({ run: RUN, calibration: OWN, isError: false });
    expect(mocks.calibrations).toHaveBeenCalledWith({ deviceId: RUN.deviceId });
    expect(mocks.definition).toHaveBeenCalledWith({ definitionId: RUN.definitionId });
  });

  it("asks again each time the report opens, and keeps what it held when that fails", async () => {
    const client = clientOf();
    const first = renderReport(client);
    await waitFor(() => expect(first.result.current.isLoading).toBe(false));
    first.unmount();

    const written = { ...OWN, writes: [{ id: "write-1" }] };
    mocks.calibrations.mockResolvedValue([EARLIER, written]);
    const second = renderReport(client);
    await waitFor(() => expect(second.result.current.calibration).toEqual(written));
    second.unmount();

    mocks.run.mockRejectedValue(new Error("down"));
    mocks.calibrations.mockRejectedValue(new Error("down"));
    const { result } = renderReport(client);
    await waitFor(() => expect(client.isFetching()).toBe(0));

    expect(result.current).toMatchObject({ run: RUN, calibration: written, isError: false });
  });

  it("is offline when the run was never read and there is no connection", async () => {
    onlineManager.setOnline(false);
    mocks.run.mockRejectedValue(new Error("down"));
    const { result } = renderReport(clientOf({ retryDelay: 0 }));

    await waitFor(() => expect(result.current.isOffline).toBe(true));

    expect(result.current).toMatchObject({ isLoading: true, isError: false });
  });

  it("has no calibration for a run nobody approved", async () => {
    mocks.calibrations.mockResolvedValue([EARLIER]);
    const { result } = renderReport();

    await waitFor(() => expect(result.current.isLoading).toBe(false));

    expect(result.current).toMatchObject({ run: RUN, isError: false });
    expect(result.current.calibration).toBeUndefined();
  });

  it("is still loading while the run's writes are on their way", async () => {
    mocks.calibrations.mockReturnValue(new Promise(() => undefined));
    const { result } = renderReport();

    await waitFor(() => expect(result.current.run).toEqual(RUN));

    expect(result.current.isLoading).toBe(true);
  });

  it("fails when the run cannot be read, and asks nothing of a device it does not know", async () => {
    mocks.run.mockRejectedValue(new Error("down"));
    const { result } = renderReport();

    await waitFor(() => expect(result.current.isError).toBe(true));

    expect(mocks.calibrations).not.toHaveBeenCalled();
    expect(mocks.definition).not.toHaveBeenCalled();
  });

  it("fails when the writes cannot be read, rather than leave the run looking unwritten", async () => {
    mocks.calibrations.mockRejectedValue(new Error("down"));
    const { result } = renderReport();

    await waitFor(() => expect(result.current.isError).toBe(true));
  });

  it("keeps the report when only the calibration's name cannot be read", async () => {
    mocks.definition.mockRejectedValue(new Error("down"));
    const { result } = renderReport();

    await waitFor(() => expect(mocks.definition).toHaveBeenCalled());
    await waitFor(() => expect(result.current.isLoading).toBe(false));

    expect(result.current).toMatchObject({ run: RUN, calibration: OWN, isError: false });
    expect(result.current.definitionName).toBeUndefined();
  });
});
