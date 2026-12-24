import { createCalibrationDefinitionVersion } from "@/test/factories";
import { server } from "@/test/msw/server";
import { renderHook, waitFor } from "@/test/test-utils";
import { parseApiError } from "@/util/apiError";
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
    expect(spy.calls[0].query).toEqual({});
  });

  it("asks with the firmware the unit reported", async () => {
    const spy = server.mount(contract.iot.getCalibrationVersionForFirmware, {
      body: createCalibrationDefinitionVersion({ definitionId: DEFINITION_ID, version: 1 }),
    });

    const { result } = renderHook(() => useCalibrationVersionForFirmware(DEFINITION_ID, "1.05"));

    await waitFor(() => {
      expect(result.current.data?.version).toBe(1);
    });
    expect(spy.calls[0].query).toEqual({ firmware: "1.05" });
  });

  it("says so when the unit answered without naming its firmware", async () => {
    const spy = server.mount(contract.iot.getCalibrationVersionForFirmware, {
      body: createCalibrationDefinitionVersion({ definitionId: DEFINITION_ID, version: 1 }),
    });

    const { result } = renderHook(() => useCalibrationVersionForFirmware(DEFINITION_ID, null));

    await waitFor(() => {
      expect(result.current.data?.version).toBe(1);
    });
    expect(spy.calls[0].query).toEqual({ firmwareUnreported: "true" });
  });

  it("asks again after a failure that is not a refusal", async () => {
    const spy = server.mount(contract.iot.getCalibrationVersionForFirmware, { status: 503 });

    const { result } = renderHook(() => useCalibrationVersionForFirmware(DEFINITION_ID, "1.05"));

    await waitFor(() => {
      expect(result.current.isError).toBe(true);
    });
    expect(spy.callCount).toBe(4);
  });

  it("takes a refusal as the answer, without asking again", async () => {
    const spy = server.mount(contract.iot.getCalibrationVersionForFirmware, {
      status: 400,
      body: {
        defined: false,
        code: "BAD_REQUEST",
        status: 400,
        message: "No released version applies to firmware 1.02",
        data: {
          code: "FIRMWARE_OUT_OF_RANGE",
          details: {
            firmwareVersion: "1.02",
            ranges: [{ version: 1, minFirmwareVersion: "1.03", maxFirmwareVersion: null }],
          },
        },
      },
    });

    const { result } = renderHook(() => useCalibrationVersionForFirmware(DEFINITION_ID, "1.02"));

    await waitFor(() => {
      expect(result.current.isError).toBe(true);
    });
    expect(parseApiError(result.current.error)?.code).toBe("FIRMWARE_OUT_OF_RANGE");
    expect(spy.callCount).toBe(1);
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
