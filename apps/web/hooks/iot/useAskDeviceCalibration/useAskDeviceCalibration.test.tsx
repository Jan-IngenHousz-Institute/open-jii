import { useRunDeviceCalibration } from "@/hooks/iot/useRunDeviceCalibration/useRunDeviceCalibration";
import { createDeviceCalibration } from "@/test/factories";
import { server } from "@/test/msw/server";
import { act, renderHook, waitFor } from "@/test/test-utils";
import { describe, expect, it } from "vitest";

import { contract } from "@repo/api/contract";

import { useAskDeviceCalibration } from "./useAskDeviceCalibration";

const HELD = createDeviceCalibration();
const REPLACED_AT = "2026-09-02T08:00:00.000Z";

function useBoth() {
  return { held: useRunDeviceCalibration(HELD.runId), ask: useAskDeviceCalibration() };
}

describe("useAskDeviceCalibration", () => {
  it("answers with the calibration as the server has it now, and gives the page that answer", async () => {
    server.mount(contract.iot.getRunDeviceCalibration, { body: HELD });
    const { result } = renderHook(useBoth);
    await waitFor(() => {
      expect(result.current.held.data?.supersededAt).toBeNull();
    });

    const spy = server.mount(contract.iot.getRunDeviceCalibration, {
      body: { ...HELD, supersededAt: REPLACED_AT },
    });
    const answer = await act(() => result.current.ask(HELD.runId));

    expect(spy.params.runId).toBe(HELD.runId);
    expect(answer).toMatchObject({ id: HELD.id, supersededAt: REPLACED_AT });
    await waitFor(() => {
      expect(result.current.held.data?.supersededAt).toBe(REPLACED_AT);
    });
  });

  it("answers null for a run that applied no calibration", async () => {
    server.mount(contract.iot.getRunDeviceCalibration, { body: null });
    const { result } = renderHook(() => useAskDeviceCalibration());

    expect(await act(() => result.current(HELD.runId))).toBeNull();
  });

  it.each([403, 503])("fails at once when the server answers %i", async (status) => {
    const spy = server.mount(contract.iot.getRunDeviceCalibration, { status });
    const { result } = renderHook(() => useAskDeviceCalibration());

    await act(async () => {
      await expect(result.current(HELD.runId)).rejects.toThrow();
    });
    expect(spy.callCount).toBe(1);
  });
});
