import { useCalibrationDefinitionRunChart } from "@/hooks/iot/useCalibrationDefinitionRunChart/useCalibrationDefinitionRunChart";
import { useCalibrationDefinitionRuns } from "@/hooks/iot/useCalibrationDefinitionRuns/useCalibrationDefinitionRuns";
import { useDeviceCalibrationRuns } from "@/hooks/iot/useDeviceCalibrationRuns/useDeviceCalibrationRuns";
import {
  createCalibrationDefinitionRunChart,
  createCalibrationDefinitionRunPage,
  createCalibrationRun,
} from "@/test/factories";
import { server } from "@/test/msw/server";
import { act, renderHook, waitFor } from "@/test/test-utils";
import { onlineManager } from "@tanstack/react-query";
import { renderHook as renderHookWithoutProviders } from "@testing-library/react";
import { afterEach, describe, expect, it } from "vitest";
import { QueryProvider } from "~/providers/QueryProvider";

import { contract } from "@repo/api/contract";
import { toast } from "@repo/ui/hooks/use-toast";

import { useCreateCalibrationRun } from "./useCreateCalibrationRun";

const DEVICE_ID = "11111111-1111-4111-8111-111111111111";
const DEFINITION_ID = "22222222-2222-4222-8222-222222222222";

describe("useCreateCalibrationRun", () => {
  afterEach(() => {
    onlineManager.setOnline(true);
  });

  it("submits a payload and receives the finished run", async () => {
    const spy = server.mount(contract.iot.createCalibrationRun, {
      status: 201,
      body: createCalibrationRun({ deviceId: DEVICE_ID, definitionId: DEFINITION_ID }),
    });

    const { result } = renderHook(() => useCreateCalibrationRun());
    const run = await result.current.mutateAsync({
      deviceId: DEVICE_ID,
      definitionId: DEFINITION_ID,
      payload: { par_sweep: [{ stimulus: "bright", par_raw: 420, par_ref: 402.12 }] },
      firmwareVersion: "1.03",
    });

    await waitFor(() => {
      expect(result.current.isSuccess).toBe(true);
    });
    expect(run.status).toBe("computed");
    expect(spy.params.deviceId).toBe(DEVICE_ID);
  });

  it("refreshes the runs of the device, and those of the calibration with their chart", async () => {
    server.mount(contract.iot.createCalibrationRun, {
      status: 201,
      body: createCalibrationRun({ deviceId: DEVICE_ID, definitionId: DEFINITION_ID }),
    });
    const ofDevice = server.mount(contract.iot.listDeviceCalibrationRuns, { body: [] });
    const ofDefinition = server.mount(contract.iot.listCalibrationDefinitionRuns, {
      body: createCalibrationDefinitionRunPage(),
    });
    const chart = server.mount(contract.iot.getCalibrationDefinitionRunChart, {
      body: createCalibrationDefinitionRunChart(),
    });
    const { result } = renderHook(() => ({
      ofDevice: useDeviceCalibrationRuns(DEVICE_ID),
      ofDefinition: useCalibrationDefinitionRuns(DEFINITION_ID, { page: 1, showTestRuns: false }),
      chart: useCalibrationDefinitionRunChart(DEFINITION_ID, { showTestRuns: false }),
      create: useCreateCalibrationRun(),
    }));
    await waitFor(() => {
      expect(result.current.ofDevice.isSuccess).toBe(true);
      expect(result.current.ofDefinition.isSuccess).toBe(true);
      expect(result.current.chart.isSuccess).toBe(true);
    });

    await act(() =>
      result.current.create.mutateAsync({
        deviceId: DEVICE_ID,
        definitionId: DEFINITION_ID,
        payload: { par_sweep: [{ stimulus: "bright", par_raw: 420, par_ref: 402.12 }] },
      }),
    );

    await waitFor(() => {
      expect(ofDevice.callCount).toBe(2);
      expect(ofDefinition.callCount).toBe(2);
      expect(chart.callCount).toBe(2);
    });
  });

  it("surfaces a rejected submission", async () => {
    server.mount(contract.iot.createCalibrationRun, { status: 400 });

    const { result } = renderHook(() => useCreateCalibrationRun());

    await expect(
      result.current.mutateAsync({
        deviceId: DEVICE_ID,
        definitionId: DEFINITION_ID,
        payload: {},
      }),
    ).rejects.toBeDefined();
  });

  it("leaves a refusal to the wizard instead of the app-wide toast", async () => {
    server.mount(contract.iot.createCalibrationRun, { status: 400 });

    const { result } = renderHookWithoutProviders(() => useCreateCalibrationRun(), {
      wrapper: QueryProvider,
    });

    await expect(
      result.current.mutateAsync({
        deviceId: DEVICE_ID,
        definitionId: DEFINITION_ID,
        payload: {},
      }),
    ).rejects.toBeDefined();
    expect(toast).not.toHaveBeenCalled();
  });

  it("fails at once with the computer offline", async () => {
    server.mount(contract.iot.createCalibrationRun, { status: 500 });
    const { result } = renderHook(() => useCreateCalibrationRun());
    onlineManager.setOnline(false);

    await expect(
      result.current.mutateAsync({ deviceId: DEVICE_ID, definitionId: DEFINITION_ID, payload: {} }),
    ).rejects.toBeDefined();
  });
});
