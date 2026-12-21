import { createDeviceCalibration } from "@/test/factories";
import { server } from "@/test/msw/server";
import { renderHook, waitFor } from "@/test/test-utils";
import { renderHook as renderHookWithoutProviders } from "@testing-library/react";
import { describe, expect, it } from "vitest";
import { QueryProvider } from "~/providers/QueryProvider";

import { contract } from "@repo/api/contract";
import { toast } from "@repo/ui/hooks/use-toast";

import { useApproveCalibrationRun } from "./useApproveCalibrationRun";

const RUN_ID = "33333333-3333-4333-8333-333333333333";

describe("useApproveCalibrationRun", () => {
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
});
