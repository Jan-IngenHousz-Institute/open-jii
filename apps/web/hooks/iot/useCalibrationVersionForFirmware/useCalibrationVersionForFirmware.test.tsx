import { createCalibrationDefinitionVersion } from "@/test/factories";
import { server } from "@/test/msw/server";
import { renderHook, waitFor } from "@/test/test-utils";
import { describe, expect, it } from "vitest";

import { contract } from "@repo/api/contract";

import { useCalibrationVersionForFirmware } from "./useCalibrationVersionForFirmware";

const DEFINITION_ID = "22222222-2222-4222-8222-222222222222";

describe("useCalibrationVersionForFirmware", () => {
  it("asks for the latest released version until the unit reports its firmware", async () => {
    const spy = server.mount(contract.iot.getCalibrationVersionForFirmware, {
      body: createCalibrationDefinitionVersion({ definitionId: DEFINITION_ID, version: 2 }),
    });

    const { result } = renderHook(() => useCalibrationVersionForFirmware(DEFINITION_ID, undefined));

    await waitFor(() => {
      expect(result.current.data?.version).toBe(2);
    });
    expect(spy.params.definitionId).toBe(DEFINITION_ID);
    expect(spy.calls[0].query).not.toHaveProperty("firmware");
  });

  it("asks with the firmware the unit reported", async () => {
    const spy = server.mount(contract.iot.getCalibrationVersionForFirmware, {
      body: createCalibrationDefinitionVersion({ definitionId: DEFINITION_ID, version: 1 }),
    });

    const { result } = renderHook(() => useCalibrationVersionForFirmware(DEFINITION_ID, "1.05"));

    await waitFor(() => {
      expect(result.current.data?.version).toBe(1);
    });
    expect(spy.calls[0].query.firmware).toBe("1.05");
  });

  it("stays put with no calibration chosen", async () => {
    const spy = server.mount(contract.iot.getCalibrationVersionForFirmware, {
      body: createCalibrationDefinitionVersion(),
    });

    const { result } = renderHook(() => useCalibrationVersionForFirmware(null, undefined));

    await waitFor(() => {
      expect(result.current.fetchStatus).toBe("idle");
    });
    expect(spy.called).toBe(false);
  });
});
