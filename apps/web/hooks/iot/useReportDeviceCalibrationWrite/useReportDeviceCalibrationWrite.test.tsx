import { createDeviceCalibration } from "@/test/factories";
import { server } from "@/test/msw/server";
import { renderHook, waitFor } from "@/test/test-utils";
import { renderHook as renderHookWithoutProviders } from "@testing-library/react";
import { describe, expect, it } from "vitest";
import { QueryProvider } from "~/providers/QueryProvider";

import { contract } from "@repo/api/contract";
import { toast } from "@repo/ui/hooks/use-toast";

import { useCalibrationDefinitionRuns } from "../useCalibrationDefinitionRuns/useCalibrationDefinitionRuns";
import { useReportDeviceCalibrationWrite } from "./useReportDeviceCalibrationWrite";

const CALIBRATION_ID = "44444444-4444-4444-8444-444444444444";
const DEFINITION_ID = "66666666-6666-4666-8666-666666666666";
const WRITE_ID = "55555555-5555-4555-8555-555555555555";

describe("useReportDeviceCalibrationWrite", () => {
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
  it("refreshes the runs of the calibration", async () => {
    server.mount(contract.iot.reportDeviceCalibrationWrite, { body: createDeviceCalibration() });
    const runs = server.mount(contract.iot.listCalibrationDefinitionRuns, { body: [] });

    const { result } = renderHook(() => ({
      runs: useCalibrationDefinitionRuns(DEFINITION_ID),
      change: useReportDeviceCalibrationWrite(),
    }));
    await waitFor(() => {
      expect(result.current.runs.isSuccess).toBe(true);
    });
    await result.current.change.mutateAsync({
      calibrationId: CALIBRATION_ID,
      writeId: WRITE_ID,
      exchanges: {},
      writeResults: { par: { verified: true } },
    });

    expect(runs.callCount).toBe(2);
  });
});
