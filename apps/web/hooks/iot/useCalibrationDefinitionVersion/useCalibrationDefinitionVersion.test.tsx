import { createCalibrationDefinitionVersion } from "@/test/factories";
import { server } from "@/test/msw/server";
import { renderHook, waitFor } from "@/test/test-utils";
import { describe, expect, it } from "vitest";

import { contract } from "@repo/api/contract";

import { useCalibrationDefinitionVersion } from "./useCalibrationDefinitionVersion";

const DEFINITION_ID = "22222222-2222-4222-8222-222222222222";

describe("useCalibrationDefinitionVersion", () => {
  it("reads one released version by its number", async () => {
    const spy = server.mount(contract.iot.getCalibrationDefinitionVersion, {
      body: createCalibrationDefinitionVersion({ definitionId: DEFINITION_ID, version: 1 }),
    });

    const { result } = renderHook(() => useCalibrationDefinitionVersion(DEFINITION_ID, 1));

    await waitFor(() => {
      expect(result.current.data?.version).toBe(1);
    });
    expect(spy.params).toMatchObject({ definitionId: DEFINITION_ID, version: "1" });
  });

  it("stays put with no version chosen", async () => {
    const spy = server.mount(contract.iot.getCalibrationDefinitionVersion, {
      body: createCalibrationDefinitionVersion(),
    });

    const { result } = renderHook(() => useCalibrationDefinitionVersion(DEFINITION_ID, null));

    await waitFor(() => {
      expect(result.current.fetchStatus).toBe("idle");
    });
    expect(spy.called).toBe(false);
  });
});
