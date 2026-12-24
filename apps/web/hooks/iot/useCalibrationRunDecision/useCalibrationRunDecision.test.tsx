import { createCalibrationRun, createDeviceCalibration } from "@/test/factories";
import { server } from "@/test/msw/server";
import { act, render, renderHook, screen } from "@/test/test-utils";
import { renderHook as renderHookWithoutProviders } from "@testing-library/react";
import { describe, expect, it, vi } from "vitest";
import { QueryProvider } from "~/providers/QueryProvider";

import { contract } from "@repo/api/contract";
import { toast } from "@repo/ui/hooks/use-toast";

import { useCalibrationRunDecision } from "./useCalibrationRunDecision";

const RUN_ID = "33333333-3333-4333-8333-333333333333";

describe("useCalibrationRunDecision", () => {
  it("resolves an approval to the calibration it applied", async () => {
    const spy = server.mount(contract.iot.approveCalibrationRun, {
      status: 201,
      body: createDeviceCalibration({ runId: RUN_ID }),
    });
    const { result } = renderHook(() => useCalibrationRunDecision());

    const applied = await act(() => result.current.approve(RUN_ID));

    expect(applied?.runId).toBe(RUN_ID);
    expect(spy.params.runId).toBe(RUN_ID);
    expect(toast).not.toHaveBeenCalled();
  });

  it("answers null for a refused approval, and says why", async () => {
    server.mount(contract.iot.approveCalibrationRun, {
      status: 400,
      body: { message: "This run was already reviewed" },
    });
    const { result } = renderHook(() => useCalibrationRunDecision());

    const applied = await act(() => result.current.approve(RUN_ID));

    expect(applied).toBeNull();
    expect(toast).toHaveBeenCalledWith(
      expect.objectContaining({
        title: "iot.calibration.review.approveFailed",
        variant: "destructive",
      }),
    );
  });

  it("names each check the blocks failed when the output schema refuses", async () => {
    server.mount(contract.iot.approveCalibrationRun, {
      status: 400,
      body: {
        defined: false,
        code: "BAD_REQUEST",
        status: 400,
        message: "Run blocks fail the output schema",
        data: {
          code: "OUTPUT_SCHEMA_FAILED",
          details: { checks: [{ code: "SCHEMA_BLOCK_MISSING", values: { block: "spec" } }] },
        },
      },
    });
    const { result } = renderHook(() => useCalibrationRunDecision());

    await act(() => result.current.approve(RUN_ID));

    expect(toast).toHaveBeenCalledWith(
      expect.objectContaining({
        title: "errors.reason.OUTPUT_SCHEMA_FAILED",
        description: "errors.reason.SCHEMA_BLOCK_MISSING:spec",
      }),
    );
  });

  it("resolves a rejection to the rejected run", async () => {
    server.mount(contract.iot.rejectCalibrationRun, {
      status: 201,
      body: createCalibrationRun({ id: RUN_ID, status: "rejected" }),
    });
    const { result } = renderHook(() => useCalibrationRunDecision());

    const rejected = await act(() => result.current.reject(RUN_ID));

    expect(rejected?.status).toBe("rejected");
  });

  // The app's own provider raises a toast for a mutation that does not ask it to stay quiet, and
  // only the last toast raised is shown.
  it("answers null for a refused rejection, and says why in one toast", async () => {
    server.mount(contract.iot.rejectCalibrationRun, {
      status: 400,
      body: { message: "This run was already reviewed" },
    });
    const { result } = renderHookWithoutProviders(() => useCalibrationRunDecision(), {
      wrapper: QueryProvider,
    });

    const rejected = await act(() => result.current.reject(RUN_ID));

    expect(rejected).toBeNull();
    expect(toast).toHaveBeenCalledTimes(1);
    const [{ title, description }] = vi.mocked(toast).mock.calls[0];
    expect(title).toBe("iot.calibration.review.rejectFailed");
    render(<>{description}</>);
    expect(screen.getByText("This run was already reviewed")).toBeInTheDocument();
  });
});
