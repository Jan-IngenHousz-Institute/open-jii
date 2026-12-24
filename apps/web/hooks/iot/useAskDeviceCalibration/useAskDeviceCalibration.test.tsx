import { useDeviceCalibrations } from "@/hooks/iot/useDeviceCalibrations/useDeviceCalibrations";
import { createDeviceCalibration } from "@/test/factories";
import { server } from "@/test/msw/server";
import { act, renderHook, waitFor } from "@/test/test-utils";
import { describe, expect, it } from "vitest";

import { contract } from "@repo/api/contract";

import { useAskDeviceCalibration } from "./useAskDeviceCalibration";

const HELD = createDeviceCalibration();
const REPLACED_AT = "2026-09-02T08:00:00.000Z";

function useBoth() {
  return { held: useDeviceCalibrations(HELD.deviceId), ask: useAskDeviceCalibration() };
}

describe("useAskDeviceCalibration", () => {
  it("answers with the calibration as the server has it now, and gives the page that answer", async () => {
    server.mount(contract.iot.listDeviceCalibrations, { body: [HELD] });
    const { result } = renderHook(useBoth);
    await waitFor(() => {
      expect(result.current.held.data?.[0].supersededAt).toBeNull();
    });

    server.mount(contract.iot.listDeviceCalibrations, {
      body: [createDeviceCalibration(), { ...HELD, supersededAt: REPLACED_AT }],
    });
    const answer = await act(() => result.current.ask(HELD.deviceId, HELD.id));

    expect(answer).toMatchObject({ id: HELD.id, supersededAt: REPLACED_AT });
    await waitFor(() => {
      expect(result.current.held.data).toHaveLength(2);
    });
  });

  it("answers nothing for a calibration the device's record does not hold", async () => {
    server.mount(contract.iot.listDeviceCalibrations, { body: [createDeviceCalibration()] });
    const { result } = renderHook(() => useAskDeviceCalibration());

    expect(await act(() => result.current(HELD.deviceId, HELD.id))).toBeUndefined();
  });

  it("fails at once when the server does not answer", async () => {
    const spy = server.mount(contract.iot.listDeviceCalibrations, { status: 503 });
    const { result } = renderHook(() => useAskDeviceCalibration());

    await act(async () => {
      await expect(result.current(HELD.deviceId, HELD.id)).rejects.toThrow();
    });
    expect(spy.callCount).toBe(1);
  });
});
