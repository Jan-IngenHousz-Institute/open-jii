import { useCalibrationVersionForFirmware } from "@/hooks/iot/useCalibrationVersionForFirmware/useCalibrationVersionForFirmware";
import { createCalibrationDefinitionVersion } from "@/test/factories";
import { server } from "@/test/msw/server";
import { renderHook, waitFor, act } from "@/test/test-utils";
import { describe, it, expect } from "vitest";

import { contract } from "@repo/api/contract";

import { useReleaseCalibrationDefinition } from "./useReleaseCalibrationDefinition";

const DEFINITION_ID = "11111111-1111-4111-8111-111111111111";

describe("useReleaseCalibrationDefinition", () => {
  it("releases the definition", async () => {
    const spy = server.mount(contract.iot.releaseCalibrationDefinition, {
      status: 201,
      body: {
        id: "22222222-2222-4222-8222-222222222222",
        definitionId: DEFINITION_ID,
        version: 1,
        captureProcedure: { instruments: [{ role: "dut" }], steps: [] },
        script: "submit({})",
        outputSchema: { blocks: {} },
        minFirmwareVersion: null,
        createdBy: "33333333-3333-4333-8333-333333333333",
        createdAt: "2026-12-20T10:00:00.000Z",
      },
    });

    const { result } = renderHook(() => useReleaseCalibrationDefinition());

    act(() => {
      result.current.mutate({ definitionId: DEFINITION_ID });
    });

    await waitFor(() => {
      expect(result.current.isSuccess).toBe(true);
    });
    expect(spy.calls).toHaveLength(1);
    expect(spy.params.definitionId).toBe(DEFINITION_ID);
  });

  it("asks again which version a unit runs once a release lands", async () => {
    server.mount(contract.iot.releaseCalibrationDefinition, {
      status: 201,
      body: createCalibrationDefinitionVersion({ definitionId: DEFINITION_ID, version: 2 }),
    });
    const versionSpy = server.mount(contract.iot.getCalibrationVersionForFirmware, {
      body: () =>
        createCalibrationDefinitionVersion({
          definitionId: DEFINITION_ID,
          version: versionSpy.callCount,
        }),
    });

    const { result } = renderHook(() => ({
      release: useReleaseCalibrationDefinition(),
      version: useCalibrationVersionForFirmware(DEFINITION_ID, "1.05"),
    }));
    await waitFor(() => {
      expect(result.current.version.data?.version).toBe(1);
    });

    act(() => {
      result.current.release.mutate({ definitionId: DEFINITION_ID });
    });

    await waitFor(() => {
      expect(result.current.version.data?.version).toBe(2);
    });
    expect(versionSpy.callCount).toBe(2);
  });

  // Another tab may have released it first; the caller has to hear about it.
  it("surfaces a refusal", async () => {
    server.mount(contract.iot.releaseCalibrationDefinition, { status: 409 });

    const { result } = renderHook(() => useReleaseCalibrationDefinition());

    act(() => {
      result.current.mutate({ definitionId: DEFINITION_ID });
    });

    await waitFor(() => {
      expect(result.current.isError).toBe(true);
    });
  });
});
