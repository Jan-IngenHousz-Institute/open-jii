import { createDeviceCalibration } from "@/test/factories";
import { server } from "@/test/msw/server";
import { renderHook, waitFor } from "@/test/test-utils";
import { describe, expect, it } from "vitest";

import { contract } from "@repo/api/contract";

import { useRunDeviceCalibration } from "./useRunDeviceCalibration";

const RUN_ID = "33333333-3333-4333-8333-333333333333";

describe("useRunDeviceCalibration", () => {
  it("reads the calibration a run applied", async () => {
    const calibration = createDeviceCalibration({ runId: RUN_ID });
    const spy = server.mount(contract.iot.getRunDeviceCalibration, { body: calibration });

    const { result } = renderHook(() => useRunDeviceCalibration(RUN_ID));

    await waitFor(() => {
      expect(result.current.data).toEqual(calibration);
    });
    expect(spy.params.runId).toBe(RUN_ID);
  });

  it("reads null for a run that applied none", async () => {
    server.mount(contract.iot.getRunDeviceCalibration, { body: null });

    const { result } = renderHook(() => useRunDeviceCalibration(RUN_ID));

    await waitFor(() => {
      expect(result.current.isSuccess).toBe(true);
    });
    expect(result.current.data).toBeNull();
  });
});
