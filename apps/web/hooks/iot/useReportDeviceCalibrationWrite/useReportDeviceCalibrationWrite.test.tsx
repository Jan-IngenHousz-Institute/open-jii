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
import { useReportDeviceCalibrationWrite } from "./useReportDeviceCalibrationWrite";

const RUN_ID = "33333333-3333-4333-8333-333333333333";
const CALIBRATION_ID = "44444444-4444-4444-8444-444444444444";
const DEFINITION_ID = "66666666-6666-4666-8666-666666666666";
const WRITE_ID = "55555555-5555-4555-8555-555555555555";

describe("useReportDeviceCalibrationWrite", () => {
  afterEach(() => {
    onlineManager.setOnline(true);
  });

  it("records per-block write results against the applied calibration", async () => {
    const spy = server.mount(contract.iot.reportDeviceCalibrationWrite, {
      body: createDeviceCalibration({
        id: CALIBRATION_ID,
        writtenToDeviceAt: "2026-09-01T10:06:00.000Z",
        writeResults: { par: { verified: true } },
      }),
    });

    const { result } = renderHook(() => useReportDeviceCalibrationWrite());
    const calibration = await result.current.mutateAsync({
      calibrationId: CALIBRATION_ID,
      writeId: WRITE_ID,
      writeResults: { par: { verified: true } },
      exchanges: { par: [{ command: "cal_par_slope,0.96", reply: "0.96" }] },
    });

    await waitFor(() => {
      expect(result.current.isSuccess).toBe(true);
    });
    expect(calibration.writtenToDeviceAt).not.toBeNull();
    expect(spy.params.calibrationId).toBe(CALIBRATION_ID);
  });

  it("leaves a refusal to the wizard instead of the app-wide toast", async () => {
    server.mount(contract.iot.reportDeviceCalibrationWrite, { status: 400 });

    const { result } = renderHookWithoutProviders(() => useReportDeviceCalibrationWrite(), {
      wrapper: QueryProvider,
    });

    await expect(
      result.current.mutateAsync({
        calibrationId: CALIBRATION_ID,
        writeId: WRITE_ID,
        exchanges: {},
        writeResults: { par: { verified: true } },
      }),
    ).rejects.toBeDefined();
    expect(toast).not.toHaveBeenCalled();
  });

  // The Runs tab of the calibration shows each run's outcome and whether it was written.
  it("refreshes the runs of the calibration and their chart", async () => {
    server.mount(contract.iot.reportDeviceCalibrationWrite, { body: createDeviceCalibration() });
    const runs = server.mount(contract.iot.listCalibrationDefinitionRuns, {
      body: createCalibrationDefinitionRunPage(),
    });
    const chart = server.mount(contract.iot.getCalibrationDefinitionRunChart, {
      body: createCalibrationDefinitionRunChart(),
    });

    const { result } = renderHook(() => ({
      runs: useCalibrationDefinitionRuns(DEFINITION_ID, { page: 1, showTestRuns: false }),
      chart: useCalibrationDefinitionRunChart(DEFINITION_ID, { showTestRuns: false }),
      change: useReportDeviceCalibrationWrite(),
    }));
    await waitFor(() => {
      expect(result.current.runs.isSuccess).toBe(true);
      expect(result.current.chart.isSuccess).toBe(true);
    });
    await result.current.change.mutateAsync({
      calibrationId: CALIBRATION_ID,
      writeId: WRITE_ID,
      exchanges: {},
      writeResults: { par: { verified: true } },
    });

    expect(runs.callCount).toBe(2);
    expect(chart.callCount).toBe(2);
  });

  it("refreshes the calibration of the run that was written", async () => {
    server.mount(contract.iot.reportDeviceCalibrationWrite, { body: createDeviceCalibration() });
    const applied = server.mount(contract.iot.getRunDeviceCalibration, { body: null });

    const { result } = renderHook(() => ({
      applied: useRunDeviceCalibration(RUN_ID),
      change: useReportDeviceCalibrationWrite(),
    }));
    await waitFor(() => {
      expect(result.current.applied.isSuccess).toBe(true);
    });
    await result.current.change.mutateAsync({
      calibrationId: CALIBRATION_ID,
      writeId: WRITE_ID,
      exchanges: {},
      writeResults: { par: { verified: true } },
    });

    expect(applied.callCount).toBe(2);
  });

  it("fails at once with the computer offline", async () => {
    server.mount(contract.iot.reportDeviceCalibrationWrite, { status: 500 });
    const { result } = renderHook(() => useReportDeviceCalibrationWrite());
    onlineManager.setOnline(false);

    await expect(
      result.current.mutateAsync({
        calibrationId: CALIBRATION_ID,
        writeId: WRITE_ID,
        exchanges: {},
        writeResults: { par: { verified: true } },
      }),
    ).rejects.toBeDefined();
  });
});
