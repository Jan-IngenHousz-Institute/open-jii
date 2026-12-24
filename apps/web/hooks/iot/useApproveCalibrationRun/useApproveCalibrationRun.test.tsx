import {
  createCalibrationDefinitionRunChart,
  createCalibrationDefinitionRunPage,
  createDeviceCalibration,
} from "@/test/factories";
import { server } from "@/test/msw/server";
import { renderHook, waitFor } from "@/test/test-utils";
import { onlineManager } from "@tanstack/react-query";
import { renderHook as renderHookWithoutProviders } from "@testing-library/react";
import { afterEach, describe, expect, it } from "vitest";
import { QueryProvider } from "~/providers/QueryProvider";

import { contract } from "@repo/api/contract";
import { toast } from "@repo/ui/hooks/use-toast";

import { useCalibrationDefinitionRunChart } from "../useCalibrationDefinitionRunChart/useCalibrationDefinitionRunChart";
import { useCalibrationDefinitionRuns } from "../useCalibrationDefinitionRuns/useCalibrationDefinitionRuns";
import { useRunDeviceCalibration } from "../useRunDeviceCalibration/useRunDeviceCalibration";
import { useApproveCalibrationRun } from "./useApproveCalibrationRun";

const RUN_ID = "33333333-3333-4333-8333-333333333333";
const DEFINITION_ID = "66666666-6666-4666-8666-666666666666";

describe("useApproveCalibrationRun", () => {
  afterEach(() => {
    onlineManager.setOnline(true);
  });

  it("approves a run and receives the applied calibration", async () => {
    const spy = server.mount(contract.iot.approveCalibrationRun, {
      status: 201,
      body: createDeviceCalibration({ runId: RUN_ID }),
    });

    const { result } = renderHook(() => useApproveCalibrationRun());
    const applied = await result.current.mutateAsync({ runId: RUN_ID });

    await waitFor(() => {
      expect(result.current.isSuccess).toBe(true);
    });
    expect(applied.runId).toBe(RUN_ID);
    expect(spy.params.runId).toBe(RUN_ID);
  });

  // A test run is refused with a sentence the page shows itself.
  it("leaves a refusal to the page instead of the app-wide toast", async () => {
    server.mount(contract.iot.approveCalibrationRun, { status: 400 });

    const { result } = renderHookWithoutProviders(() => useApproveCalibrationRun(), {
      wrapper: QueryProvider,
    });

    await expect(result.current.mutateAsync({ runId: RUN_ID })).rejects.toBeDefined();
    expect(toast).not.toHaveBeenCalled();
  });

  // The Runs tab of the calibration shows each run's outcome and whether it was written.
  it("refreshes the runs of the calibration and their chart", async () => {
    server.mount(contract.iot.approveCalibrationRun, {
      status: 201,
      body: createDeviceCalibration(),
    });
    const runs = server.mount(contract.iot.listCalibrationDefinitionRuns, {
      body: createCalibrationDefinitionRunPage(),
    });
    const chart = server.mount(contract.iot.getCalibrationDefinitionRunChart, {
      body: createCalibrationDefinitionRunChart(),
    });

    const { result } = renderHook(() => ({
      runs: useCalibrationDefinitionRuns(DEFINITION_ID, { page: 1, showTestRuns: false }),
      chart: useCalibrationDefinitionRunChart(DEFINITION_ID, { showTestRuns: false }),
      change: useApproveCalibrationRun(),
    }));
    await waitFor(() => {
      expect(result.current.runs.isSuccess).toBe(true);
      expect(result.current.chart.isSuccess).toBe(true);
    });
    await result.current.change.mutateAsync({ runId: RUN_ID });

    expect(runs.callCount).toBe(2);
    expect(chart.callCount).toBe(2);
  });

  it("refreshes the calibration the run applied", async () => {
    server.mount(contract.iot.approveCalibrationRun, {
      status: 201,
      body: createDeviceCalibration(),
    });
    const applied = server.mount(contract.iot.getRunDeviceCalibration, { body: null });

    const { result } = renderHook(() => ({
      applied: useRunDeviceCalibration(RUN_ID),
      change: useApproveCalibrationRun(),
    }));
    await waitFor(() => {
      expect(result.current.applied.isSuccess).toBe(true);
    });
    await result.current.change.mutateAsync({ runId: RUN_ID });

    expect(applied.callCount).toBe(2);
  });

  it("fails at once with the computer offline", async () => {
    server.mount(contract.iot.approveCalibrationRun, { status: 500 });
    const { result } = renderHook(() => useApproveCalibrationRun());
    onlineManager.setOnline(false);

    await expect(result.current.mutateAsync({ runId: RUN_ID })).rejects.toBeDefined();
  });
});
