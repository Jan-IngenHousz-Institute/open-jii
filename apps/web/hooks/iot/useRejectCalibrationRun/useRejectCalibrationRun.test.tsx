import {
  createCalibrationDefinitionRunChart,
  createCalibrationDefinitionRunPage,
  createCalibrationRun,
} from "@/test/factories";
import { server } from "@/test/msw/server";
import { renderHook, waitFor } from "@/test/test-utils";
import { onlineManager } from "@tanstack/react-query";
import { afterEach, describe, expect, it } from "vitest";

import { contract } from "@repo/api/contract";

import { useCalibrationDefinitionRunChart } from "../useCalibrationDefinitionRunChart/useCalibrationDefinitionRunChart";
import { useCalibrationDefinitionRuns } from "../useCalibrationDefinitionRuns/useCalibrationDefinitionRuns";
import { useRunDeviceCalibration } from "../useRunDeviceCalibration/useRunDeviceCalibration";
import { useRejectCalibrationRun } from "./useRejectCalibrationRun";

const RUN_ID = "33333333-3333-4333-8333-333333333333";
const DEFINITION_ID = "66666666-6666-4666-8666-666666666666";

describe("useRejectCalibrationRun", () => {
  afterEach(() => {
    onlineManager.setOnline(true);
  });

  it("rejects a run and receives it back as rejected", async () => {
    const spy = server.mount(contract.iot.rejectCalibrationRun, {
      body: createCalibrationRun({ id: RUN_ID, status: "rejected" }),
    });

    const { result } = renderHook(() => useRejectCalibrationRun());
    const run = await result.current.mutateAsync({ runId: RUN_ID });

    await waitFor(() => {
      expect(result.current.isSuccess).toBe(true);
    });
    expect(run.status).toBe("rejected");
    expect(spy.params.runId).toBe(RUN_ID);
  });

  // The Runs tab of the calibration shows each run's outcome and whether it was written.
  it("refreshes the runs of the calibration and their chart", async () => {
    server.mount(contract.iot.rejectCalibrationRun, { body: createCalibrationRun() });
    const runs = server.mount(contract.iot.listCalibrationDefinitionRuns, {
      body: createCalibrationDefinitionRunPage(),
    });
    const chart = server.mount(contract.iot.getCalibrationDefinitionRunChart, {
      body: createCalibrationDefinitionRunChart(),
    });

    const { result } = renderHook(() => ({
      runs: useCalibrationDefinitionRuns(DEFINITION_ID, { page: 1, showTestRuns: false }),
      chart: useCalibrationDefinitionRunChart(DEFINITION_ID, { showTestRuns: false }),
      change: useRejectCalibrationRun(),
    }));
    await waitFor(() => {
      expect(result.current.runs.isSuccess).toBe(true);
      expect(result.current.chart.isSuccess).toBe(true);
    });
    await result.current.change.mutateAsync({ runId: RUN_ID });

    expect(runs.callCount).toBe(2);
    expect(chart.callCount).toBe(2);
  });

  it("refreshes the calibration the run applied, which another reviewer may have approved", async () => {
    server.mount(contract.iot.rejectCalibrationRun, { body: createCalibrationRun() });
    const applied = server.mount(contract.iot.getRunDeviceCalibration, { body: null });

    const { result } = renderHook(() => ({
      applied: useRunDeviceCalibration(RUN_ID),
      change: useRejectCalibrationRun(),
    }));
    await waitFor(() => {
      expect(result.current.applied.isSuccess).toBe(true);
    });
    await result.current.change.mutateAsync({ runId: RUN_ID });

    expect(applied.callCount).toBe(2);
  });

  it("fails at once with the computer offline", async () => {
    server.mount(contract.iot.rejectCalibrationRun, { status: 500 });
    const { result } = renderHook(() => useRejectCalibrationRun());
    onlineManager.setOnline(false);

    await expect(result.current.mutateAsync({ runId: RUN_ID })).rejects.toBeDefined();
  });
});
